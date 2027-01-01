import { startElapsedTimer } from '#dom'
import { dofetch2, dofetch3 } from '#common/dofetch'
import type { EnrichedSet } from './view'

type Callbacks = {
	onClose: () => void
	onHighlight: (genes: string[]) => void
	/** of the button, for this number of genes */
	getHighlightLabel: (numGenes: number) => string
}

/** of the image that the server draws */
const WIDTH = 540
const HEIGHT = 360

/** The enrichment plot of one gene set, an image that the server draws, as wide as the holder at most */
export class EnrichmentPlot {
	holder: any
	on: Callbacks
	/** the request of what is shown, or pending, or failed */
	key?: string
	/** the image, which the browser keeps until it is revoked */
	url?: string

	constructor(holder: any, on: Callbacks) {
		this.holder = holder
		this.on = on
	}

	/** Shows its own error, so the caller need not wait. body: the request of the enrichment, with the name of the set.
	 * isRetry: not from the cache, which keeps an error too */
	async show(set: EnrichedSet, body: any, isRetry = false) {
		const key = JSON.stringify(body)
		if (key == this.key && !isRetry) return
		this.hide()
		this.key = key
		this.holder.property('hidden', false)
		const div = this.holder.append('div').attr('data-testid', 'sjpp-geneSetBars-enrichment')
		div.style('padding-top', '15px')
		this.renderHeading(div)
		const plot = div.append('div').style('margin-top', '10px')
		const stopTimer = startElapsedTimer(plot, 'Drawing the enrichment plot...')
		try {
			const image = await (isRetry ? dofetch2 : dofetch3)('genesetEnrichment', { body })
			// another gene set was clicked, or the plot was closed, meanwhile
			if (key != this.key) return
			if (!(image instanceof Blob)) throw new Error(image?.error || 'No image returned from server')
			this.url = URL.createObjectURL(image)
			stopTimer()
			plot.text('')
			this.renderImage(plot, set, this.url)
		} catch (e: any) {
			if (key != this.key) return
			console.error(e)
			stopTimer()
			plot.text('')
			const text = `The enrichment plot is not available: ${e?.message || e}`
			plot.append('div').style('margin-bottom', '10px').text(text)
			const button = plot.append('button').attr('type', 'button').text('Try again')
			button.on('click', () => void this.show(set, body, true))
		} finally {
			stopTimer()
		}
	}

	hide() {
		this.key = undefined
		if (this.url) URL.revokeObjectURL(this.url)
		this.url = undefined
		this.holder.property('hidden', true).selectAll('*').remove()
	}

	/** without the name of the set, which is the title of the image */
	renderHeading(div: any) {
		const heading = div.append('div')
		heading.append('span').style('margin-right', '10px').text('Enrichment plot')
		heading
			.append('button')
			.attr('type', 'button')
			.attr('aria-label', 'Close the enrichment plot')
			.text('×')
			.on('click', () => this.on.onClose())
	}

	renderImage(plot: any, set: EnrichedSet, url: string) {
		plot
			.append('img')
			.attr('alt', `Enrichment plot of ${set.name}`)
			.attr('src', url)
			.attr('width', WIDTH)
			.attr('height', HEIGHT)
			.style('max-inline-size', '100%')
			.style('block-size', 'auto')
		const row = plot.append('div').style('margin-top', '10px')
		if (set.genes.length)
			row
				.append('button')
				.attr('type', 'button')
				.attr('class', 'sja_menuoption')
				.style('padding', '3px')
				.style('margin-right', '10px')
				.text(this.on.getHighlightLabel(set.genes.length))
				.on('click', () => this.on.onHighlight(set.genes))
		row.append('a').attr('href', url).attr('download', `${set.name}_GSEA.png`).text('Download image')
	}
}
