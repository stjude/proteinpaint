/** How the gene volcano and the plots beside it mark the same genes: each sets its own entry when it is drawn, and calls
 * that of the other, which is absent while that plot is not shown. */
export type GeneLink = {
	volcano?: {
		hover: (genes: string[]) => void
		/** the gene that is ringed and named until another is; none when undefined */
		pin: (gene?: string) => void
		/** what config.highlightedData holds to highlight these genes */
		getRowKeys: (genes: string[]) => string[]
		/** Of a volcano whose rows are not genes: gets the rows of these genes, which hover() and getRowKeys() need */
		loadGenes?: (genes: string[]) => Promise<void>
	}
	scatter?: {
		hover: (genes: string[]) => void
		/** the gene that was clicked in the other plot */
		pick: (gene: string) => void
	}
}

/** the fill of a dot whose gene is hovered in the other plot */
export const LINKED_COLOR = '#ffa200'

/** the name of a pinned gene, over the dots that it sits on */
export function drawGeneName(g: any, gene: string, x: number, y: number) {
	g.append('text')
		.attr('x', x)
		.attr('y', y)
		.attr('text-anchor', 'middle')
		.attr('font-size', 12)
		.attr('font-style', 'italic')
		.attr('stroke', 'white')
		.attr('stroke-width', 3)
		.attr('stroke-linejoin', 'round')
		.attr('paint-order', 'stroke')
		.text(gene)
}
