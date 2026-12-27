import { Menu, addGeneSearchbox, sayerror, isoformSelect } from '#dom'
import type { GeneModel, IsoformCollectionTerm } from '#dom/types/isoformSelect'
import type { Div } from '../../types/d3'
import { dofetch3 } from '#common/dofetch'
import { getColors } from '#shared/common.js'
import { pickCollectionFraction } from './termCollectionFractionSelection.ts'
import { ISOFORM_EXPRESSION } from '#types'
import type { SearchHandlerCallback } from '../TermTypeSearch.ts'

/*
note:
	the ui allows both single and multi selection
	even when termCollectionSelectionMode=fraction, the numerator/denominator check columns are not shown up front
	this is to avoid complicating single term selection
*/

export class SearchHandler {
	callback!: SearchHandlerCallback
	app: any
	dom!: { errDiv: Div; isoformDiv?: Div; fractionDiv?: Div }
	currentGene: string | null = null
	termCollectionSelectionMode?: 'fraction'

	init(opts) {
		this.callback = opts.callback
		this.app = opts.app
		this.termCollectionSelectionMode = opts.termCollectionSelectionMode
		const holder = opts.holder.append('div').style('padding', '10px 0px')
		this.dom = {
			errDiv: holder.append('div').style('margin', '5px 0px').style('display', 'none')
		}

		const geneSearch = addGeneSearchbox({
			tip: new Menu({ padding: '0px' }),
			genome: opts.genomeObj,
			row: holder,
			searchOnly: 'gene',
			callback: async () => {
				try {
					this.dom.errDiv.style('display', 'none')
					if (!geneSearch.geneSymbol) throw new Error('No gene selected')
					// guard against duplicate fires for the same gene
					if (geneSearch.geneSymbol === this.currentGene) return
					this.currentGene = geneSearch.geneSymbol
					// isoformDiv is created after the search box so results appear below
					if (this.dom.isoformDiv) this.dom.isoformDiv.remove()
					this.dom.isoformDiv = holder.append('div')
					await this.showIsoforms(geneSearch.geneSymbol, opts.genomeObj)
				} catch (e: unknown) {
					this.dom.errDiv.style('display', 'block')
					sayerror(this.dom.errDiv, 'Error: ' + (e instanceof Error ? e.message : String(e)))
				}
			}
		})
	}

	async showIsoforms(gene: string, genomeObj: any) {
		if (!gene) throw new Error('No gene selected')

		// deep lookup to get all isoforms for this gene
		const data = await dofetch3('genelookup', { body: { genome: genomeObj.name, input: gene, deep: 1 } })
		if (!data.gmlst?.length) throw new Error(`No isoforms found for ${gene}`)

		// filter to ENST isoforms, then check which have data via server-side lookup
		const enstCandidates = data.gmlst.filter((gm: any) => gm.isoform?.startsWith('ENST'))
		if (enstCandidates.length === 0) throw new Error(`No Ensembl transcript isoforms found for ${gene}`)

		const { available } = await dofetch3('termdb/isoformAvailability', {
			body: {
				genome: genomeObj.name,
				dslabel: this.app.vocabApi.vocab.dslabel,
				isoforms: enstCandidates.map((gm: any) => gm.isoform)
			}
		})
		const availableSet = new Set(available || [])
		const enstModels = enstCandidates.filter((gm: any) => availableSet.has(gm.isoform))
		if (enstModels.length === 0) throw new Error(`No isoforms with data found for ${gene}`)

		// bail if the user already searched a different gene while we were fetching
		if (gene !== this.currentGene) return

		const div = this.dom.isoformDiv!
		div.append('div').style('margin-bottom', '8px').style('opacity', 0.65).text(`${gene} — select isoform(s):`)

		isoformSelect({
			holder: div,
			allgm: enstModels,
			multiSelect: true,
			// a single checked isoform yields an individual term, 2+ yield a collection
			getSubmitLabel: (selectedCount: number) =>
				selectedCount === 1 ? 'Select One Isoform' : `Create Collection (${selectedCount})`,
			onMultiSelect: (selected: GeneModel[]) => {
				if (selected.length === 1) {
					// Single isoform: create individual isoformExpression term
					this.selectIsoform(selected[0].isoform, gene)
				} else {
					// Multiple isoforms: create a custom termCollection
					this.selectCollection(selected, gene)
				}
			}
		})
	}

	getUnit() {
		return this.app.vocabApi.termdbConfig.queries.isoformExpression?.unit || 'TPM'
	}

	selectIsoform(isoform: string, gene: string) {
		const name = `${isoform} ${this.getUnit()}`
		this.callback({ term: { isoform, gene, name, type: ISOFORM_EXPRESSION }, q: {} })
	}

	selectCollection(gms: GeneModel[], gene: string) {
		const isoforms = gms.map(gm => gm.isoform)
		const term = getIsoformCollectionTerm(
			`${gene} Isoforms (${this.getUnit()})`,
			isoforms,
			getColors(isoforms.length) as (isoform: string) => string
		)
		if (this.termCollectionSelectionMode === 'fraction') {
			if (!this.dom?.isoformDiv) throw new Error('isoform result holder is missing')
			this.dom.fractionDiv?.remove()
			this.dom.fractionDiv = this.dom.isoformDiv.append('div').style('margin-top', '10px')
			pickCollectionFraction({
				holder: this.dom.fractionDiv,
				term,
				callback: tw => this.callback(tw)
			})
			return
		}
		this.callback({ term, q: {} })
	}
}

/** a custom numeric termCollection with an isoform expression term for each isoform */
export function getIsoformCollectionTerm(
	name: string,
	isoforms: string[],
	getColor: (isoform: string) => string
): IsoformCollectionTerm {
	return {
		type: 'termCollection',
		isCustom: true,
		memberType: 'numeric',
		name,
		termlst: isoforms.map(isoform => ({ id: isoform, name: isoform, type: ISOFORM_EXPRESSION, isoform })),
		propsByTermId: Object.fromEntries(isoforms.map(isoform => [isoform, { color: getColor(isoform) }])),
		isleaf: true
	}
}

/** Filter gene models to ENST isoforms that exist in the available items list.
 *  If availableItems is empty, all ENST isoforms are returned (no filtering). */
export function filterIsoforms(gmlst: GeneModel[], availableItems: string[]) {
	const itemSet = new Set(availableItems)
	return gmlst.filter(gm => gm.isoform?.startsWith('ENST') && (itemSet.size === 0 || itemSet.has(gm.isoform)))
}
