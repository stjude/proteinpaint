import tape from 'tape'
import * as d3s from 'd3-selection'
import { dtsnvindel } from '#shared/common.js'
import { SearchHandler } from '../geneVariant.ts'

function getConfig(hideSampleTypeSelect: boolean) {
	return {
		hideSampleTypeSelect,
		queries: { snvindel: {} },
		sampleTypes: { 1: { name: 'Primary', plural_name: 'Primary' }, 2: { name: 'Relapse', plural_name: 'Relapses' } },
		assayAvailability: {
			byDt: {
				[dtsnvindel]: {
					byOrigin: {
						somatic: { bySampleType: { 1: { hasSamples: true } } },
						germline: { bySampleType: { 2: { hasSamples: true } } }
					}
				}
			}
		}
	}
}

tape('sample type row is omitted while availability follows origin changes', async test => {
	const holder = d3s.select('body').append('div')
	const handler = new SearchHandler()
	await handler.init({
		holder,
		app: { vocabApi: { termdbConfig: getConfig(true) } },
		genomeObj: {},
		callback: async () => {}
	})
	test.equal(holder.selectAll('table tr').size(), 3, 'does not create a sample type row')
	test.equal(handler.dom.sampleTypeSelectRow, undefined, 'has no sample type row')
	test.equal(
		holder.selectAll('.sjpp-genesearch-sampletype-checkboxes').size(),
		0,
		'does not create sample type checkboxes'
	)
	test.ok(handler.mayApplySampleType(), 'can apply without a selector')
	test.deepEqual(handler.term.sampleTypes, [1, 2], 'applies all available sample types')
	test.equal(handler.term.sampleTypeLabel, '', 'uses an unrestricted label')

	const origins = holder.selectAll<HTMLInputElement, unknown>('.sjpp-genesearch-origin-checkboxes input').nodes()
	test.equal(origins.length, 2, 'renders the origin choices')
	origins[0].click()
	test.ok(handler.mayApplySampleType(), 'can apply after an origin change')
	test.deepEqual(handler.term.sampleTypes, [2], 'updates available sample types for the chosen origin')
	test.equal(holder.selectAll('table tr').size(), 3, 'does not create a row on refresh')
	if (test['_ok']) holder.remove()
	test.end()
})

tape('sample type row and selection remain available when enabled', async test => {
	const holder = d3s.select('body').append('div')
	const handler = new SearchHandler()
	await handler.init({
		holder,
		app: { vocabApi: { termdbConfig: getConfig(false) } },
		genomeObj: {},
		callback: async () => {}
	})
	test.equal(holder.selectAll('table tr').size(), 4, 'creates the sample type row')
	const boxes = holder.selectAll<HTMLInputElement, unknown>('.sjpp-genesearch-sampletype-checkboxes input').nodes()
	test.equal(boxes.length, 2, 'creates a checkbox per sample type')
	boxes[0].click()
	test.ok(handler.mayApplySampleType(), 'can apply a checkbox selection')
	test.deepEqual(handler.term.sampleTypes, [2], 'applies the selected sample types')
	if (test['_ok']) holder.remove()
	test.end()
})
