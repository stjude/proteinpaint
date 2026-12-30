import tape from 'tape'
import { select } from 'd3-selection'
import { fetchOmnisearch, searchInit } from '../search.ts'
import { detectOne } from '../../../test/test.helpers.js'

/* Tests
        - gene search returns gene matches with their available data types
        - typed coordinate (with candidates) resolves to chr/start/stop
        - typed coordinate WITHOUT candidates is not resolved (server gates coord resolution on the client regex)
        - dictionary term search returns matching terms
        - sample search returns matching samples (dataset allows displaying sample ids)
        - sample search finds a sample by an alias
        - Enter on a text without a match offers the chatbot, and does not send the text to it

        fetchOmnisearch() is the server-call half of the mass omnisearch (see client/mass/search.ts, where it
        is separated from the rendering). These tests hit the termdb/chat omnisearch route directly against the
        TermdbTest / hg38-test dataset (no app/DOM). TermdbTest has snvindel/cnv/svfusion (so genomeBrowser is
        available and coordinates resolve) and uses selectCohort, so dictionary search needs a valid cohortStr.
*/

/*************************
 reusable helper functions
**************************/

const genome = 'hg38-test'
const dslabel = 'TermdbTest'
// TP53 locus on hg38 (= hg38-test defaultcoord); used for the gene and coordinate cases
const TP53_COORD = { chr: 'chr17', start: 7666657, stop: 7688274 }
const coordPrompt = `${TP53_COORD.chr}:${TP53_COORD.start}-${TP53_COORD.stop}`
// a sample name present in TermdbTest (same sample the plots/sampleView tests use)
const SAMPLE_NAME = '2646'
// the aliases of that sample
const SAMPLE_ALIASES = ['SJ-2646', 'TB-2646-D']

/**************
 test sections
***************/
tape('\n', function (test) {
	test.comment('-***- mass/omnisearch fetchOmnisearch -***-')
	test.end()
})

tape('gene search returns gene matches with data types', async function (test) {
	test.timeoutAfter(10000)
	const data = await fetchOmnisearch({ genome, dslabel, prompt: 'TP53' })

	test.ok(Array.isArray(data.genes), 'genes should be an array')
	const genes = Array.isArray(data.genes) ? data.genes : []
	const tp53 = genes.find(g => g.gene == 'TP53')
	test.equal(
		tp53?.dataTypes?.genomeBrowser,
		true,
		'TP53 should have the genomeBrowser data type (TermdbTest has snvindel/cnv/svfusion)'
	)
	test.notOk(data.coord, 'no coordinate should be resolved for a gene prompt (no coordCandidates sent)')
	test.end()
})

tape('gene search returns methylation', async function (test) {
	test.timeoutAfter(10000)
	const data = await fetchOmnisearch({ genome, dslabel, prompt: 'TP53' })
	test.ok(Array.isArray(data.genes), 'genes should be an array')
	const tp53 = data.genes.find(g => g.gene == 'TP53')
	test.ok(tp53, 'genes should include TP53')
	test.equal(tp53?.dataTypes?.dnaMethylation, true, 'TP53 should have the dnaMethylation data type')
	test.notOk(data.coord, 'no coordinate should be resolved for a gene prompt (no coordCandidates sent)')
	test.end()
})

tape('TP53 offers SNV/indel, CNV and SV/fusion data types', async function (test) {
	test.timeoutAfter(10000)
	// These are the three genomic-alteration data types the omnisearch surfaces as per-gene action buttons
	// (SNV/indel, CNV, SV/fusion) and that together enable the "Genome Browser" option. TermdbTest defines
	// all three queries, so TP53 should report each as available.
	const variantTypes = [
		{ key: 'snvindel', label: 'SNV/indel' },
		{ key: 'cnv', label: 'CNV' },
		{ key: 'svfusion', label: 'SV/fusion' }
	]
	const data = await fetchOmnisearch({ genome, dslabel, prompt: 'TP53' })
	const tp53 = data.genes.find(g => g.gene == 'TP53')
	test.ok(tp53, 'genes should include TP53')
	for (const { key, label } of variantTypes) {
		test.equal((tp53?.dataTypes as any)?.[key], true, `TP53 should offer ${label}`)
	}
	test.end()
})

tape('typed coordinate (with candidates) resolves to chr/start/stop', async function (test) {
	test.timeoutAfter(10000)
	// the client (parseCoordCandidates) sends both "chr"-prefixed and bare spellings
	const bareChr = TP53_COORD.chr.replace(/^chr/, '') // "chr17" -> "17"
	const data = await fetchOmnisearch({
		genome,
		dslabel,
		prompt: coordPrompt,
		include: ['coord'],
		coordCandidates: [coordPrompt, `${bareChr}:${TP53_COORD.start}-${TP53_COORD.stop}`]
	})

	test.ok(data.coord, 'coord should be resolved when coordCandidates are sent')
	test.equal(data.coord?.chr, TP53_COORD.chr, 'resolved chr should match')
	test.equal(data.coord?.start, TP53_COORD.start, 'resolved start should match')
	test.equal(data.coord?.stop, TP53_COORD.stop, 'resolved stop should match')
	test.end()
})

tape('typed coordinate without candidates is not resolved (server gates on the client regex)', async function (test) {
	test.timeoutAfter(10000)
	const data = await fetchOmnisearch({ genome, dslabel, prompt: coordPrompt })
	test.notOk(data.coord, 'coord should NOT be resolved when no coordCandidates are sent')
	test.end()
})

tape('dictionary term search returns matching terms', async function (test) {
	test.timeoutAfter(10000)
	// TermdbTest uses selectCohort, so dictionary search needs a valid cohortStr
	const data = await fetchOmnisearch({
		genome,
		dslabel,
		prompt: 'sex',
		cohortStr: 'ABC',
		usecase: { target: 'dictionary', detail: 'term' }
	})

	test.ok(Array.isArray(data.dictionaryTerms), 'dictionaryTerms should be an array')
	const terms = Array.isArray(data.dictionaryTerms) ? data.dictionaryTerms : []
	test.ok(
		terms.some((t: any) => /sex/i.test(t?.name || '')),
		'dictionaryTerms should include a term whose name matches "sex" (e.g. "Sex")'
	)
	test.end()
})

tape('sample search returns matching samples', async function (test) {
	test.timeoutAfter(10000)
	// TermdbTest allows displaying sample ids, so the matched sample is returned with its id; a dataset
	// that disallows it (authApi.canDisplaySampleIds) returns [] here instead.
	const data = await fetchOmnisearch({ genome, dslabel, prompt: SAMPLE_NAME, include: ['samples'] })

	test.ok(Array.isArray(data.samples), 'samples should be an array')
	const match = (data.samples || []).find(s => s.name == SAMPLE_NAME)
	test.ok(match, `samples should include the sample named "${SAMPLE_NAME}"`)
	test.ok(match?.id != null, 'the matched sample should carry its sample id')
	test.end()
})

tape('sample search finds a sample by an alias', async function (test) {
	test.timeoutAfter(10000)
	// a part of the second alias, in another case
	const data = await fetchOmnisearch({ genome, dslabel, prompt: 'tb-2646', include: ['samples'] })

	test.deepEqual(
		(data.samples || []).map(s => s.name),
		[SAMPLE_NAME],
		'samples should be the one sample that has the alias'
	)
	test.deepEqual(data.samples?.[0]?.aliases, SAMPLE_ALIASES, 'the matched sample should carry its aliases')

	const byName = await fetchOmnisearch({ genome, dslabel, prompt: SAMPLE_NAME, include: ['samples'] })
	const match = (byName.samples || []).find(s => s.name == SAMPLE_NAME)
	test.deepEqual(match?.aliases, SAMPLE_ALIASES, 'a sample matched by its name should carry its aliases')
	test.end()
})

tape('Enter on a text without a match offers the chatbot, and does not send the text to it', async function (test) {
	test.timeoutAfter(10000)
	const holder: any = select(document.body).append('div')
	const askSelector = '[data-testid=sjpp-mass-omnisearch-askchat]'
	const text = 'zzz no such item'

	const api: any = await searchInit({ app: getApp({ chat: {} }), subheader: holder })
	const search = api.Inner
	const submitted: string[] = []
	search.submitChat = async (prompt: string) => void submitted.push(prompt)

	const button: any = await detectOne({
		elem: search.popup.tip.dnode,
		selector: askSelector,
		trigger: () => pressEnter(search, text)
	})
	test.deepEqual(submitted, [], 'should not send the text on Enter')
	test.equal(search.dom.inputNode.value, text, 'should keep the text in the input')

	button.click()
	test.deepEqual(submitted, [text], 'should send the text when the button is clicked')
	search.dom.inputNode.value = 'edited'
	button.click()
	test.deepEqual(submitted, [text, 'edited'], 'should send the text that is in the input at the click')

	search.popup.hide()
	search.dom.inputNode.value = 'edited'
	search.offerChat(text)
	test.notOk(search.popup.tip.dnode.querySelector(askSelector), 'should not offer it for text that was edited since')

	const noChat: any = await searchInit({ app: getApp({}), subheader: holder })
	await pressEnter(noChat.Inner, text)
	while (!noChat.Inner.popup.tip.dnode.textContent) await new Promise(r => setTimeout(r, 20))
	test.equal(noChat.Inner.popup.tip.dnode.textContent, 'No match', 'should offer nothing for a dataset without chat')

	if ((test as any)._ok) {
		search.popup.tip.destroy()
		noChat.Inner.popup.tip.destroy()
		holder.remove()
	}
	test.end()
})

/** the parts of the mass app that the search component uses, for a dataset with these queries */
function getApp(queries: any) {
	const state = { activeCohort: 0, nav: { activeTab: 1 }, termdbConfig: { queries, displaySampleIds: true } }
	return {
		opts: { debug: true },
		getState: () => state,
		dispatch: () => {},
		vocabApi: { vocab: { genome, dslabel }, state: {}, termdbConfig: state.termdbConfig }
	}
}

function pressEnter(search: any, text: string) {
	search.dom.inputNode.value = text
	search.dom.inputNode.dispatchEvent(new KeyboardEvent('keyup', { key: 'Enter', code: 'Enter' }))
}
