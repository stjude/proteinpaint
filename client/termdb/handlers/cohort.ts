import { appInit } from '../app'
import { vocabInit } from '../vocabulary'
import { TermTypes } from '#types'
import type { SearchHandlerCallback } from '../TermTypeSearch.ts'

export class SearchHandler {
	callback!: SearchHandlerCallback
	app: any
	init(opts) {
		this.callback = opts.callback
		this.app = opts.app
		const holder = opts.holder.append('div').style('padding', '10px 0px')
		// get all user-built cohorts from embedder
		const cohorts = this.app.vocabApi.app?.opts?.opts?.cohorts0
		if (!cohorts?.length) return
		// convert cohorts to terms
		const terms = cohorts.map(cohort => {
			const term = {
				id: cohort.id,
				name: cohort.name,
				type: TermTypes.COHORT,
				filter0: cohort.filter,
				isleaf: true,
				parent_id: null
			}
			return term
		})

		// build frontend vocab using cohort terms
		const vocabApi = vocabInit({ vocab: { terms } })

		// render cohort terms in termdb tree
		appInit({
			holder,
			vocabApi,
			state: {
				nav: { header_mode: 'hide_search' }
			},
			tree: {
				click_term: tw => {
					this.callback(tw)
				}
			}
		})
	}
}
