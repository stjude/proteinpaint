import { stripAccessionVersion } from '#shared'
import type { Menu } from '#dom'

/** Lets a gene search box, in this row and with this menu, take the id of a transcript too. The gene search knows genes
 * only and would answer "not found", so one of these ids is taken on the way down to its input (capture on the row),
 * before the search's own keyup; any other text goes on to the search. Matched without version and case, and given to
 * the callback as listed. */
export function takeTranscriptIds(row: any, ids: string[], tip: Menu, callback: (id: string) => void) {
	const idOf = new Map(ids.map(id => [stripAccessionVersion(id).toUpperCase(), id]))
	row.node().addEventListener(
		'keyup',
		(event: KeyboardEvent) => {
			if (event.key != 'Enter' || event.isComposing) return
			const input = event.target as HTMLInputElement
			const id = idOf.get(stripAccessionVersion(String(input.value || '').trim()).toUpperCase())
			if (!id) return
			event.stopPropagation()
			// the gene search's pending lookup sees an empty input and does not reopen its menu
			input.value = ''
			tip.hide()
			callback(id)
		},
		true
	)
}
