import tape from 'tape'
import * as d3s from 'd3-selection'
import { dtsnvindel } from '#shared/common.js'
import { SearchHandler } from '../geneVariant.ts'

function getConfig(hasSampleAncestry: boolean) {
	return {
		hasSampleAncestry,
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

async function getHandler(holder: any, hasSampleAncestry: boolean) {
	const handler = new SearchHandler()
	await handler.init({
		holder,
		app: { vocabApi: { termdbConfig: getConfig(hasSampleAncestry) } },
		genomeObj: {},
		callback: async () => {}
	})
	return handler
}

const getSampleTypeBoxes = (holder: any) =>
	holder.selectAll('.sjpp-genesearch-sampletype-checkboxes input').nodes() as HTMLInputElement[]

tape(
	'sample type checkboxes are omitted without sample ancestry, while availability follows origin changes',
	async test => {
		const holder = d3s.select('body').append('div')
		const handler = await getHandler(holder, false)
		test.equal(getSampleTypeBoxes(holder).length, 0, 'does not create sample type checkboxes')
		const [td1, td2] = handler.dom.sampleTypeSelectRow
		test.equal(td1.style('display'), 'none', 'hides the label of the sample type row')
		test.equal(td2.style('display'), 'none', 'hides the cell of the sample type row')
		test.ok(handler.mayApplySampleType(), 'can apply without a selector')
		test.deepEqual(handler.term.sampleTypes, [1, 2], 'applies all available sample types')
		test.equal(handler.term.sampleTypeLabel, '', 'uses an unrestricted label')

		const origins = holder.selectAll<HTMLInputElement, unknown>('.sjpp-genesearch-origin-checkboxes input').nodes()
		test.equal(origins.length, 2, 'renders the origin choices')
		origins[0].click()
		test.equal(getSampleTypeBoxes(holder).length, 0, 'does not create sample type checkboxes on an origin change')
		test.ok(handler.mayApplySampleType(), 'can apply after an origin change')
		test.deepEqual(handler.term.sampleTypes, [2], 'updates available sample types for the chosen origin')
		if (test['_ok']) holder.remove()
		test.end()
	}
)

tape('sample type selection is applied for a dataset with sample ancestry', async test => {
	const holder = d3s.select('body').append('div')
	const handler = await getHandler(holder, true)
	test.equal(holder.selectAll('table tr').size(), 4, 'creates the sample type row')
	const boxes = getSampleTypeBoxes(holder)
	test.equal(boxes.length, 2, 'creates a checkbox per sample type')
	boxes[0].click()
	test.ok(handler.mayApplySampleType(), 'can apply a checkbox selection')
	test.deepEqual(handler.term.sampleTypes, [2], 'applies the selected sample types')
	test.equal(handler.term.sampleTypeLabel, 'Relapses', 'names the selected sample types')
	if (test['_ok']) holder.remove()
	test.end()
})

tape('a single sample type is shown, disabled, for a dataset with sample ancestry', async test => {
	const holder = d3s.select('body').append('div')
	const handler = await getHandler(holder, true)

	const origins = holder.selectAll<HTMLInputElement, unknown>('.sjpp-genesearch-origin-checkboxes input').nodes()
	origins[0].click()
	const boxes = getSampleTypeBoxes(holder)
	test.equal(boxes.length, 1, 'keeps the checkbox of the one sample type available for the chosen origin')
	test.equal(boxes[0].checked, true, 'checks it')
	test.equal(boxes[0].disabled, true, 'disables it')
	test.ok(handler.mayApplySampleType(), 'can apply the single sample type')
	test.deepEqual(handler.term.sampleTypes, [2], 'applies the sample type')
	test.equal(handler.term.sampleTypeLabel, '', 'uses an unrestricted label')
	if (test['_ok']) holder.remove()
	test.end()
})
