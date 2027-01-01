import type { SampleTypes } from '#types'
import { getSelectedCheckboxValues, renderCheckboxSelect } from './checkboxSelect.ts'
import { table2col } from './table2col.js'

/** renders a "Sample Type" row holding the sample type checkboxes, for a query
 * (e.g. queries.geneExpression or queries.dnaMethylation) that has sample types. Returns the
 * sample type select, undefined when there is nothing to render, see canRenderSampleTypes().
 * chosen: sample type ids to draw as selected, from getChosenSampleTypes(); every one when absent */
export function mayRenderSampleTypeRow(holder: any, query: any, termdbConfig: any, chosen?: number[]) {
	holder.selectAll('*').remove()
	const sampleTypes = query?.sampleTypes
	if (!canRenderSampleTypes(sampleTypes, termdbConfig)) return
	const table = table2col({ holder, margin: '0px 0px 15px 0px' })
	const [td1, td2] = table.addRow()
	td1.text('Sample Type')
	td2.style('padding-left', '10px')
	return renderSampleTypeSelect(td2, sampleTypes, termdbConfig, chosen?.map(String))
}

/** a query's sample types that have a parent: the types of the samples that data read by case, such as a
 * genome browser track, maps each case to */
export function getChildSampleTypeQuery(query: any, termdbConfig: any) {
	if (!query?.sampleTypes) return query
	const sampleTypes = query.sampleTypes.filter(t => Number.isInteger(termdbConfig.sampleTypes?.[t]?.parent_id))
	return { ...query, sampleTypes }
}

/** the ids of a kept choice of sample types (e.g. the genome browser's config.sampleTypes, which a
 * launcher may set from the sample types of another query) that the query has. undefined for none, or every
 * one, of them, which reads every sample */
export function getChosenSampleTypes(query: any, sampleTypes?: number[] | null) {
	if (!sampleTypes?.length || !query?.sampleTypes?.length) return
	const chosen = query.sampleTypes.filter(t => sampleTypes.includes(t))
	return chosen.length && chosen.length < query.sampleTypes.length ? chosen : undefined
}

/** the sample types and label to set on a term, from the select mayRenderSampleTypeRow()
 * rendered for the query. undefined when the select is rendered but nothing in it is
 * selectable, which getSelectedSampleTypes() has already alerted. */
export function getTermSampleTypes(sampleTypeSelect: any, query: any, termdbConfig: any) {
	const opts = { sampleTypeSelect, querySampleTypes: query?.sampleTypes }
	const sampleTypes = getSelectedSampleTypes(opts)
	if (sampleTypeSelect && !sampleTypes?.length) return
	return { sampleTypes, sampleTypeLabel: mayGetSampleTypeLabel({ ...opts, termdbConfig }) }
}

/** the label that names these sample type ids: their plural names, as mayGetSampleTypeLabel() gives a
 * select with a subset of its sample types selected */
export function getSampleTypeLabel(sampleTypes: number[], termdbConfig: any) {
	const names: string[] = []
	for (const sampleType of sampleTypes) {
		const config = termdbConfig.sampleTypes[sampleType]
		if (!config) throw new Error(`sample type '${sampleType}' not found in termdbConfig.sampleTypes`)
		names.push(config.plural_name)
	}
	return names.join(', ')
}

/** Sets the sample types and the sample type label of a term, for a dataset with sample ancestry.
 * querySampleTypes: the sample types of the data that the term reads, undefined when they have none.
 * - an unrestricted term gets the sample types of its data, on every fill: a term that states no sample types, or
 *   whose label is empty, which is the label of every sample type of its data. Those of a geneVariant term change
 *   with its groupset and origins, so the ones of an earlier fill must not be kept
 * - a restricted term keeps its sample types, which are a choice, such as one of a term picker or a url, also
 *   when its data no longer have them
 * - the label is set from the term's sample types, so that it always names the ones that the term has: empty for
 *   exactly the sample types of its data, since that restricts nothing, as mayGetSampleTypeLabel() does for the
 *   select
 * - a term that still has no sample types has no label */
export function fillTermSampleTypes(term: any, querySampleTypes: number[] | undefined, termdbConfig: any) {
	// read before the label is set below
	const isRestricted = term.sampleTypes && term.sampleTypeLabel !== ''
	if (!isRestricted) {
		// copied, so that the term does not share the array of the query
		if (querySampleTypes) term.sampleTypes = [...querySampleTypes]
		else delete term.sampleTypes
	}
	if (!term.sampleTypes) {
		delete term.sampleTypeLabel
		return
	}
	// term.sampleTypes is defined, so querySampleTypes must also be defined
	if (!querySampleTypes) throw new Error('querySampleTypes is missing')
	const hasEverySampleType =
		term.sampleTypes.length == querySampleTypes.length && querySampleTypes.every(t => term.sampleTypes.includes(t))
	term.sampleTypeLabel = hasEverySampleType ? '' : getSampleTypeLabel(term.sampleTypes, termdbConfig)
}

// renders sample type checkboxes, all checked by default. At least one sample
// type always stays checked: a click that would uncheck the last checked box is cancelled.
// Nothing is rendered for a dataset without sample ancestry, see canRenderSampleTypes().
// A single sample type is checked and disabled
export function renderSampleTypeSelect(holder: any, querySampleTypes?: any, termdbConfig?: any, selected?: string[]) {
	holder.selectAll('*').remove()

	if (!canRenderSampleTypes(querySampleTypes, termdbConfig)) return

	const sampleTypeConfig: SampleTypes = {}
	for (const sampleType of querySampleTypes) {
		sampleTypeConfig[sampleType] = termdbConfig.sampleTypes[sampleType]
	}

	return renderCheckboxSelect(
		holder,
		Object.entries(sampleTypeConfig).map(([value, config]) => ({ value, label: config.name })),
		{
			className: 'sjpp-genesearch-sampletype-checkboxes',
			lastCheckedTitle: 'At least one sample type must be selected',
			selected
		}
	)
}

/** whether checkboxes are rendered for these sample types: only for a dataset with sample ancestry
 * (termdbConfig.hasSampleAncestry), and then for any number of them. A single one leaves nothing to
 * choose, and is rendered to show which of the dataset's sample types is used */
export function canRenderSampleTypes(sampleTypes: any, termdbConfig: any): boolean {
	if (!termdbConfig?.hasSampleAncestry) return false
	return Array.isArray(sampleTypes) && sampleTypes.length > 0
}

/** returns the sample types to assign on the termwrapper: those selected via the
 * checkboxes rendered by renderSampleTypeSelect(), or the available sample types
 * implicitly assigned when no selector is rendered.
 * undefined when there are no sample types to assign at all. */
export function getSelectedSampleTypes(opts: { sampleTypeSelect?: any; querySampleTypes?: number[] }) {
	const { sampleTypeSelect, querySampleTypes } = opts
	if (sampleTypeSelect) {
		const selectedSampleTypes = getSelectedCheckboxValues(sampleTypeSelect)!.map(Number)
		if (!selectedSampleTypes.length) window.alert('Please select at least one sample type.')
		return selectedSampleTypes
	}
	// no selector was rendered: assign all available sample types
	return querySampleTypes?.length ? querySampleTypes : undefined
}

// builds a sample type label based on sample type selections;
// unrestricted/all selections and implicit selections produce an empty label.
export function mayGetSampleTypeLabel(opts: {
	sampleTypeSelect?: any
	querySampleTypes?: number[]
	termdbConfig?: any
}) {
	const { sampleTypeSelect, querySampleTypes, termdbConfig } = opts
	if (!querySampleTypes) return
	if (!sampleTypeSelect) return querySampleTypes.length ? '' : undefined
	const selected = getSelectedCheckboxValues(sampleTypeSelect)
	if (!selected) return
	if (selected.length == querySampleTypes.length) return ''
	return getSampleTypeLabel(selected.map(Number), termdbConfig)
}
