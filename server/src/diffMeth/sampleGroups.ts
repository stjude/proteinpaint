import type { DiffMethRequest } from '#types'
import { sampleLimitAlert } from '#shared'
import { eligibleMethylationSamples } from '#src/utils/methylationMatrix.ts'
import { buildGroupValues, droppedSamplesAlert, resolveGroups, type SampleGroups } from '#src/utils/sampleGroups.ts'

/** The alert for groups over the sample limit of one differential methylation run, or '' */
export function dmSampleLimitAlert(groups: SampleGroups, ds: any): string {
	return sampleLimitAlert(groups.group1names.length + groups.group2names.length, ds.cohort?.termdb?.uiLabels?.samples)
}

/** Resolve the two sample groups + any confounder value arrays for DM.
 * Wraps the shared `buildGroupValues` with DM-specific dataset query
 * lookup and user-facing alert messages (rendered directly in the
 * volcano UI, vs DE's engineer-facing strings). */
export async function resolveDmSampleGroups(
	param: DiffMethRequest,
	ds: any,
	term_results: any,
	term_results2: any
): Promise<SampleGroups> {
	if (param.samplelst?.groups?.length != 2)
		throw new Error('Exactly 2 sample groups are required for differential methylation analysis.')
	// a group may be defined by a filter
	const groups = await resolveGroups(param.samplelst.groups, param, ds)
	if (groups[0].values?.length < 1) throw new Error('Group 1 has no samples. Please select at least one sample.')
	if (groups[1].values?.length < 1) throw new Error('Group 2 has no samples. Please select at least one sample.')

	/* Same resolver the cache key and the fresh run use, so the sample set a group is
	built against always comes from the matrix that will actually be tested. Each element
	entry carries its own allSampleSet (built at startup in mds3.init.js), because the
	matrices need not hold identical sample sets. */
	/* Not resolveElementQuery: the pre-analysis call carries no element_type, and on a CpG-only
	dataset that resolved 'promoter' and threw -- so a dataset whose only offer IS the scan could
	never get past the sample counts the group picker shows. */
	const allSampleSet = eligibleMethylationSamples(ds, param.element_type)

	const g1 = await buildGroupValues(
		groups[0].values,
		allSampleSet,
		ds,
		param.tw,
		param.tw2,
		term_results,
		term_results2,
		param.__protected__
	)
	const g2 = await buildGroupValues(
		groups[1].values,
		allSampleSet,
		ds,
		param.tw,
		param.tw2,
		term_results,
		term_results2,
		param.__protected__
	)

	const alerts: string[] = []
	if (g1.names.length < 1) alerts.push('No samples in group 1 have methylation data available.')
	if (g2.names.length < 1) alerts.push('No samples in group 2 have methylation data available.')
	const commonnames = g1.names.filter(x => g2.names.includes(x))
	if (commonnames.length)
		alerts.push(`${commonnames.length} sample(s) appear in both groups. Please remove duplicates.`)

	// absent when no sample was dropped
	const sampleAlert = droppedSamplesAlert([g1.dropped, g2.dropped], ds)
	return {
		group1names: g1.names,
		group2names: g2.names,
		conf1_group1: g1.conf1,
		conf1_group2: g2.conf1,
		conf2_group1: g1.conf2,
		conf2_group2: g2.conf2,
		alerts,
		...(sampleAlert ? { sampleAlert } : {})
	}
}
