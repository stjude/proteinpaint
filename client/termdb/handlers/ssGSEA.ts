import { appInit } from '../app.js'
import { TermTypes } from '#types'
import type { SearchHandlerCallback, SelectedTw } from '../TermTypeSearch.ts'

export class SearchHandler {
	callback!: SearchHandlerCallback
	app: any
	async init(opts) {
		this.callback = opts.callback
		this.app = opts.app
		/* NOTE
		hardcodes to first of geneset db!
		later the db name will be specified in termdbConfig
		*/
		const genesetDbName = Object.keys(opts.genomeObj.termdbs || {})[0]
		if (!genesetDbName) throw 'genesetDbName missing'
		await appInit({
			holder: opts.holder,
			state: {
				dslabel: genesetDbName,
				genome: opts.genomeObj.name,
				nav: { header_mode: 'search_only' }
			},
			tree: {
				click_term: ({ term }: SelectedTw) => {
					// todo
					this.callback({ term: { id: term.id, type: TermTypes.SSGSEA, name: term.name }, q: {} })
				}
			}
		})

		opts.holder.select('input.tree_search').attr('data-testid', 'sjpp-ssgsea-search')

		// TODO button to launch geneset edit ui to add geneset and compute custom term
		// TODO register this custom term
		// TODO show this custom term for selection
	}
}
