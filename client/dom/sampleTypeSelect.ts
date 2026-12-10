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

/** the label that mayGetSampleTypeLabel() gives the select drawing these sample type ids */
export function getSampleTypeLabel(sampleTypes: number[], termdbConfig: any) {
	return sampleTypes.map(t => termdbConfig.sampleTypes[t].plural_name).join(', ')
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
function canRenderSampleTypes(sampleTypes: any, termdbConfig: any): boolean {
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
	return selected.map(sampleType => termdbConfig.sampleTypes[sampleType].plural_name).join(', ')
}
