// Mass omnisearch: the SEARCH tab component (MassSearch), plus its request side: decide which result kinds to
// search for the typed text and build ONE request (planSearch, pure), and call the server (fetchOmnisearch).
// What each result kind does lives in ./handlers.
import { getCompInit, type RxComponent } from '#rx'
import { dofetch3 } from '#common/dofetch'
import { escapeHtml } from '#dom'
import type { OmnisearchRequest, OmnisearchResult, ChatRequest, ChatResponse } from '#types'
import type { MassAppApi } from '../types/mass'
import debounce from 'debounce'
import { initHandlers } from './loadHandlers.ts'
import type { HandlerDeps, OmnisearchHandler } from './types.ts'
import { buildResultList, renderEntry, describeSearchable } from './results.ts'
import type { ResultsPopup } from './popup.ts'
import { Launcher } from './launcher.ts'
import { addActionButton } from './buttons.ts'

/** wait this long after the last keystroke before searching */
export const SEARCH_DEBOUNCE_MS = 250
/** Set a minimum prompt length for chat submission */
const MIN_PROMPT_LENGTH_FOR_CHAT = 5

export type SearchPlan = {
	prompt: string
	/** `include` lists the key of every handler that searches this text, plus any extra fields they need */
	request: OmnisearchRequest
}

/** Ask every handler whether it searches the typed text. The request's `include` list is the keys of those that
 * do, in handler order. Returns null when no handler does (the results popup is then cleared). `enter` is true
 * when the user pressed Enter. */
export function planSearch(
	handlers: OmnisearchHandler[],
	rawPrompt: string,
	opts: { enter: boolean }
): SearchPlan | null {
	const prompt = rawPrompt.trim()
	if (!prompt) return null
	const input = { prompt, enter: opts.enter }
	const searched = handlers.filter(h => h.includeInSearch(input))
	if (!searched.length) return null
	return {
		prompt,
		request: Object.assign({ include: searched.map(h => h.key) }, ...searched.map(h => h.requestExtras?.(input)))
	}
}

/** Server call: POST the prompt to termdb/chat in omnisearch mode and return the OmnisearchResult. Takes
 * plain params (no DOM / component) so it can be integration-tested against a running server on its own.
 * Without `include` the server searches only dictionary terms and genes (see OmnisearchRequest). */
export async function fetchOmnisearch(
	opts: {
		genome: string
		dslabel: string
		prompt: string
		cohortStr?: string
		usecase?: any
		treeFilter?: any
		/** aborts the request, e.g. when a newer keystroke supersedes this search */
		signal?: AbortSignal
	} & OmnisearchRequest
): Promise<OmnisearchResult> {
	const { signal, ...body } = opts
	const data: OmnisearchResult = await dofetch3('termdb/chat', { signal, body: { ...body, omnisearch: true } })
	if (data.error) throw data.error
	return data
}

/** The mass SEARCH tab: a search-as-you-type omnisearch (dictionary variables, genes, samples, genomic regions)
 * that launches plots.
 * Module map: handlers/ (one per result kind: when it is searched, its rows, what clicking does),
 * search.ts (this component, merge the handlers' requests + server call), results.ts (generic headings/notes/list),
 * popup.ts (results popup), launcher.ts (plot launchers shared by handlers). */
class MassSearch implements RxComponent {
	static type = 'search'
	type: string
	opts: any
	app: MassAppApi
	dom!: any
	state: any
	id!: string
	/** one per result kind, initialized once from the dataset config in init() */
	handlers!: OmnisearchHandler[]
	/** chat (LLM) is available for this dataset */
	isChat = false
	popup!: ResultsPopup
	launcher!: Launcher
	/** aborts the in-flight omnisearch request when a newer search, or a clear, supersedes it */
	private searchAbort?: AbortController
	/** debounced search-as-you-type; kept on the component so main() can cancel a queued search */
	private debouncedSearch!: ((plan: SearchPlan) => void) & { clear: () => void }

	constructor(opts: any) {
		this.type = MassSearch.type
		this.opts = opts
		this.app = opts.app
		this.opts.usecase = this.opts.usecase || { target: 'dictionary', detail: 'term' }
	}

	getState(appState: any) {
		return {
			cohortStr:
				appState.activeCohort == -1 || !appState.termdbConfig.selectCohort
					? ''
					: appState.termdbConfig.selectCohort.values[appState.activeCohort].keys.slice().sort().join(','),
			search: appState.search,
			nav: appState.nav,
			termdbConfig: appState.termdbConfig
		}
	}

	async init(appState) {
		// No server request here: each search resolves dictionary terms, genes, samples and a typed coordinate
		// in a single request. Everything that depends only on the dataset is decided once, here.
		this.handlers = await initHandlers({ app: this.app, termdbConfig: appState.termdbConfig })
		this.isChat = Boolean(appState.termdbConfig?.queries?.chat)
		await this.initDom()
	}

	async initDom() {
		// keeping this module importable in plain Node for test/search.unit.spec.ts (planSearch)
		const [{ ResultsPopup }, { keyupEnter }] = await Promise.all([import('./popup.ts'), import('#src/client')])
		const subheader = this.opts.subheader
		// grows to fit the selected gene's action buttons
		this.dom = {
			bubbleDiv: subheader
				.append('div')
				.attr('class', 'sjpp_show_scrollbar')
				.style('margin', '5px 20px 0px 20px')
				.style('height', this.isChat ? '200px' : 'auto')
				.style('max-height', '200px')
				.style('overflow', 'auto')
				.style('scroll-behavior', 'smooth')
		}

		const inputSel = subheader
			.append('input')
			.attr('type', 'search')
			.attr('data-testid', 'sjpp-mass-omnisearch-input')
			.style('margin', '15px')
			.style('padding', '17px')
			.style('border-radius', '34px')
			.attr('size', 70)
			.attr('placeholder', this.isChat ? 'Search an item, or ask a question' : 'Search an item')
		this.dom.inputNode = inputSel.node()

		// tells the user what can be searched; generated from the same handlers that gate the search
		subheader
			.append('div')
			.attr('data-testid', 'sjpp-mass-omnisearch-searchable')
			.style('margin', '-5px 20px 10px 20px')
			.style('font-size', '.8em')
			.style('opacity', 0.6)
			.text(describeSearchable(this.handlers))

		this.popup = new ResultsPopup(this.dom.inputNode, { noMatchText: 'No match' })
		this.launcher = new Launcher({
			app: this.app,
			popup: this.popup,
			getActiveTab: () => this.state?.nav?.activeTab
		})

		this.debouncedSearch = debounce((plan: SearchPlan) => void this.runSearch(plan), SEARCH_DEBOUNCE_MS)

		inputSel
			// search-as-you-type: debounced; never searches samples
			.on('keyup.search', (event: KeyboardEvent) => {
				if (keyupEnter(event)) return
				const plan = planSearch(this.handlers, (event.target as HTMLInputElement).value, { enter: false })
				if (!plan) {
					this.debouncedSearch.clear()
					this.searchAbort?.abort() // drop any in-flight request for text that is no longer there
					this.popup.hide()
					return
				}
				this.debouncedSearch(plan)
			})
			.on('keyup.submit', async (event: KeyboardEvent) => {
				if (!keyupEnter(event)) return
				const value = (event.target as HTMLInputElement).value
				// Enter runs the full search immediately, including samples
				this.debouncedSearch.clear()
				const plan = planSearch(this.handlers, value, { enter: true })
				if (!plan) {
					this.popup.hide()
					return
				}
				await this.runSearch(plan, this.isChat ? () => this.offerChat(value) : undefined)
			})
			.node()
			.focus()
	}

	/** One omnisearch request. A newer search or a clear aborts it; an aborted request renders nothing and
	 * shows no error. `onEmpty`, when given, runs instead of showing "No match" (used to offer the chatbot after
	 * Enter; omitted for typing-as-you-go searches). */
	async runSearch(plan: SearchPlan, onEmpty?: () => void) {
		this.searchAbort?.abort()
		const { signal } = (this.searchAbort = new AbortController())
		try {
			const data = await fetchOmnisearch({
				genome: this.app.vocabApi.vocab.genome,
				dslabel: this.app.vocabApi.vocab.dslabel,
				prompt: plan.prompt,
				cohortStr: this.getState(this.app.getState()).cohortStr,
				usecase: this.opts.usecase,
				treeFilter: this.app.vocabApi.state?.treeFilter,
				...plan.request,
				signal
			})
			if (signal.aborted) return // belt and braces: a reused cached response can still resolve after abort
			const list = buildResultList(this.handlers, data)
			if (!list.length) {
				if (onEmpty) onEmpty()
				else this.popup.showNoMatch()
			} else this.popup.showRows(list, (tr, entry) => renderEntry(tr, entry, this.getHandlerDeps()))
		} catch (e: any) {
			if (signal.aborted) return // superseded: not an error to show
			if (e.stack) console.log(e.stack)
			this.popup.clear()
			this.popup.showError(e)
		}
	}

	private getHandlerDeps(): HandlerDeps {
		return {
			app: this.app,
			launcher: this.launcher,
			popup: this.popup,
			addBubble: arg => this.addBubble(arg)
		}
	}

	/** Add a message bubble. `msg` is html (it may contain hyperlinks) and must already be escaped when it
	 * includes user input. `me`: if 1, the user's side. Returns the bubble so it can be modified. */
	addBubble(arg: { msg: string; me?: number }) {
		const bubble = this.dom.bubbleDiv
			.append('div')
			.style('padding', '10px')
			.html(`${arg.me ? '<span style="font-size:.7em">[ME]</span> ' : ''}${arg.msg}`)
		if (arg.me) bubble.style('background', '#f1f1f1')
		const n = this.dom.bubbleDiv.node()
		n.scrollTop = n.scrollHeight // scroll to bottom
		return bubble
	}

	/** Offer to send the text to the chatbot, after a search for it had no match. It is sent only on the click,
	 * since the text may be a mistyped sample name, and the LLM provider may be an external service. */
	offerChat(value: string) {
		// the user kept typing: this result is not for the text that is in the input now
		if (this.dom.inputNode.value !== value) return
		const holder = this.popup.openNoMatch()
		addActionButton(holder, this.getHandlerDeps(), {
			label: 'Ask the chatbot',
			testid: 'sjpp-mass-omnisearch-askchat',
			// what is in the input now: the button stays visible for a moment after the text is edited
			onClick: () => this.submitChat(this.dom.inputNode.value.trim())
		})
	}

	async submitChat(prompt: string) {
		if (!prompt) return
		this.debouncedSearch.clear()
		this.searchAbort?.abort() // drop any in-flight omnisearch request; its late response must not reopen the popup
		this.popup.hide()
		this.addBubble({ msg: escapeHtml(prompt), me: 1 })
		this.dom.inputNode.value = ''
		const serverBubble = this.addBubble({ msg: '...' }) // Keep server bubble always below prompt bubble so that responses are below the prompt always
		if (prompt.length <= MIN_PROMPT_LENGTH_FOR_CHAT) {
			serverBubble.text('Your prompt is too short. Enter a longer prompt.')
			return
		}
		const body: ChatRequest = {
			genome: this.app.vocabApi.vocab.genome,
			dslabel: this.app.vocabApi.vocab.dslabel,
			filter: this.app.vocabApi.state.termfilter?.filter,
			prompt
		}
		try {
			const data = await dofetch3('termdb/chat', { body })
			if (data.error) throw data.error

			const result: ChatResponse = data
			if (result.type === 'text') {
				serverBubble.text(result.text)
			} else if (result.type === 'html') {
				serverBubble.html(result.html)
			} else if (result.type === 'plot') {
				// A field whose value carries a `possible_options` array means the server could not resolve
				// that term and is offering the user a choice: show click boxes. Otherwise the plot state is
				// complete and can be dispatched directly.
				const optionField = findPossibleOptionsField(result.plot)
				if (optionField) {
					this.showPossibleOptions(serverBubble, result.plot, optionField, result.msg)
				} else {
					this.app.dispatch({ type: 'plot_create', config: result.plot })
					serverBubble.text(`${result.msg ? result.msg + '. ' : ''}Please refer to the plot generated below.`)
				}
			}
		} catch (e: any) {
			if (e.stack) console.log(e.stack)
			serverBubble.html(`Error: ${escapeHtml(String(e.message || e))}`)
		}
	}

	/** Render click boxes for an incomplete plot state. `fieldKey` is the field of `plot` whose value holds
	 * `possible_options`. Clicking a box completes the plot state and dispatches plot_create. An option
	 * completes the plot in one of two ways:
	 *  - opt.config: a config patch merged into the plot (the incomplete field is dropped), e.g. the genome
	 *    browser view sets blockIsProteinMode
	 *  - otherwise: the incomplete field is set to { id: opt.id }, e.g. survival term selection -> term:{id} */
	showPossibleOptions(bubble: any, plot: any, fieldKey: string, msg?: string) {
		const options = plot[fieldKey].possible_options || []
		bubble.text(`${msg ? msg + '. ' : ''}Multiple options are available. Please select one:`)
		const boxDiv = bubble.append('div').style('margin-top', '5px')
		for (const opt of options) {
			boxDiv
				.append('button')
				.attr('type', 'button')
				.attr('class', 'sja_menuoption')
				.attr('data-testid', `sjpp-mass-chat-option-${opt.id}`)
				.style('display', 'inline-block')
				.style('margin', '3px')
				.style('padding', '5px 10px')
				.style('border', 'none')
				.style('border-radius', '5px')
				.style('font', 'inherit')
				.style('cursor', 'pointer')
				.text(opt.name)
				.on('click', () => {
					const config = JSON.parse(JSON.stringify(plot))
					if (opt.config) {
						delete config[fieldKey]
						Object.assign(config, opt.config)
					} else {
						config[fieldKey] = { id: opt.id }
					}
					this.app.dispatch({ type: 'plot_create', config })
					bubble.selectAll('*').remove()
					bubble.text(`Selected "${opt.name}". Please refer to the plot generated below.`)
				})
		}
	}

	main() {
		// A hidden subheader means this tab is not visible: don't focus the input (avoids accidental typing)
		// and dismiss the results popup so it doesn't linger over another tab's content. Also cancel any
		// queued or in-flight search so a late result can't reopen the popup over the other tab.
		if (this.opts.subheader.style('display') == 'none') {
			this.debouncedSearch.clear()
			this.searchAbort?.abort()
			this.dom.inputNode.blur()
			this.popup.hide()
			return
		}
		if (this.opts?.focus != 'off') this.dom.inputNode.focus()
	}
}

export const searchInit = getCompInit(MassSearch)

/** Scan a plot state for a field whose value carries a `possible_options` array, indicating the server
 * could not resolve that term and is offering the user a list of choices. Returns the field name (e.g.
 * 'term') or null if the plot state is complete. */
export function findPossibleOptionsField(plot: any): string | null {
	if (!plot || typeof plot !== 'object') return null
	for (const key of Object.keys(plot)) {
		const val = plot[key]
		if (val && typeof val === 'object' && Array.isArray(val.possible_options)) return key
	}
	return null
}
