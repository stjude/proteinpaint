import tape from 'tape'
import * as d3s from 'd3-selection'
import { SearchHandler } from '../geneVariant.ts'
import { dtcnv, dtsnvindel, dtfusionrna } from '#shared/common.js'
import { hg38 } from '../../../test/testdata/genomes'
import { sleep } from '../../../test/test.helpers.js'
import { vocabInit } from '../../vocabulary'

/*
Tests:
	Search handler layout
    Single gene input
    Coordinate input
    Coordinate input is not offered where the dataset cannot query a region
    Coordinate input follows the mutation type
    Matrix coordinate input needs every dt to take a region
    Change mutation type
    Gene set input
	Gene set input - custom name
	Remembered settings are offered for the picked gene
	Remembered settings are applied on Enter
	Remembered settings of another mutation type do not lead
	Remembered settings are cleared on changing the mutation type
	Remembered settings are cleared on changing the input type
	Remembered settings are not offered where the q would be dropped
*/

/*************************
 reusable helper functions
**************************/

async function getVocabApi() {
	const vocabApi = vocabInit({ state: { vocab: { genome: 'hg38-test', dslabel: 'TermdbTest' } } })
	if (!vocabApi) throw 'vocabApi is missing'
	await vocabApi.getTermdbConfig()
	return vocabApi
}

const vocabApi: any = await getVocabApi()

function getHolder() {
	const holder = d3s.select('body').append('div')
	return holder
}

/* a vocabApi whose termdbConfig.queries[].methods[] are replaced, by query, with those given.
A copy, as the termdbConfig is shared with the other tests */
function getVocabApiByMethods(methodsByQuery: { [query: string]: string[] }) {
	const termdbConfig = structuredClone(vocabApi.termdbConfig)
	for (const [query, methods] of Object.entries(methodsByQuery)) termdbConfig.queries[query].methods = methods
	return Object.assign(Object.create(vocabApi), { termdbConfig })
}

/* the placeholder of the gene search input and the label of the single gene input type, which
both say whether a region is taken */
function getSingleInputState(holder) {
	const geneSearchInput: any = holder
		.select('[data-testid="sjpp-genevariant-geneSearchDiv"]')
		.select('input[type="search"]')
		.node()
	const label = holder
		.select('[data-testid="sjpp-genevariant-genesetTypeRadios"]')
		.selectAll('label')
		.filter((d: any) => d.value == 'single')
		.text()
		.trim() // past the &nbsp; that make_radios() puts before a label
	return { placeholder: geneSearchInput?.placeholder, label }
}

async function initializeSearchHandler(opts) {
	const handler = new SearchHandler()
	const callback = opts.callback || (() => {})
	await handler.init({
		holder: opts.holder,
		app: { vocabApi: opts.vocabApi || vocabApi },
		genomeObj: hg38,
		keepsQ: opts.keepsQ,
		msg: opts.msg,
		usecase: opts.usecase,
		callback
	})
	return handler
}

/**************
 test sections
***************/

tape('\n', function (test) {
	test.comment('-***- geneVariant search handler -***-')
	test.end()
})

tape('Search handler layout', async test => {
	const holder = getHolder()
	await initializeSearchHandler({ holder })
	const mutationTypeRadiosDiv = holder.select('[data-testid="sjpp-genevariant-mutationTypeRadios"]')
	test.ok(
		mutationTypeRadiosDiv.selectAll('input[type="radio"]').size() > 0,
		'Mutation type radio buttons should be present'
	)
	const inputTypeRadiosDiv = holder.select('[data-testid="sjpp-genevariant-genesetTypeRadios"]')
	test.equal(
		inputTypeRadiosDiv.selectAll('input[type="radio"]').size(),
		2,
		'Input type radio buttons should be present'
	)
	const searchDiv = holder.select('[data-testid="sjpp-genevariant-geneSearchDiv"]')
	test.equal(searchDiv.selectAll('input[type="search"]').size(), 1, 'Gene search input should be present')
	if (test['_ok']) holder.remove()
	test.end()
})

tape('Matrix search handler only shows gene search', async test => {
	let tw
	const holder = getHolder()
	const handler = await initializeSearchHandler({
		holder,
		usecase: { target: 'matrix' },
		callback: _tw => (tw = _tw)
	})

	test.equal(handler.q.type, 'values', 'matrix q should use values')
	test.equal(holder.selectAll('input[type="search"]').size(), 1, 'should show one gene search input')
	test.equal(
		holder.selectAll('input[type="radio"], input[type="checkbox"], select').size(),
		0,
		'should show no other selectors'
	)
	test.equal(handler.mutationTypeRadio, undefined, 'should not initialize mutation type selector')
	test.equal(handler.inputTypeRadio, undefined, 'should not initialize gene set selector')
	test.equal(handler.mutationTypeTerms, undefined, 'should not initialize mutation type selector state')
	test.equal(handler.maxNumGenes, undefined, 'should not initialize gene set selector state')
	test.equal(handler.originSelect, undefined, 'should not initialize origin selector')
	test.equal(handler.queryOrigins, undefined, 'should not initialize origin selector state')
	test.equal(handler.sampleTypeSelect, undefined, 'should not initialize sample type selector')
	test.equal(handler.querySampleTypes, undefined, 'should not initialize sample type selector state')

	const geneSearchInput: any = holder.select('input[type="search"]').node()
	geneSearchInput.value = 'TP53'
	geneSearchInput.dispatchEvent(new KeyboardEvent('keyup', { key: 'Enter', code: 'Enter', bubbles: true }))
	await sleep(100)
	test.equal(tw.q.type, 'values', 'submitted matrix q should use values')
	test.deepEqual(Object.keys(tw.q), ['type'], 'matrix q should not include mutation selector properties')
	test.equal(tw.term.genes[0].gene, 'TP53', 'should submit the selected gene')
	test.equal(tw.term.childTerms, undefined, 'should not initialize mutation type terms')
	test.equal(tw.q.origins, undefined, 'should not set origin selector values')
	test.equal(tw.term.sampleTypes, undefined, 'should not set sample type selector values')
	test.equal(tw.term.sampleTypeLabel, undefined, 'should not set sample type label')

	if (test['_ok']) holder.remove()
	test.end()
})

tape('Single gene input', async test => {
	let tw
	const callback = _tw => {
		tw = _tw
	}
	const holder = getHolder()
	await initializeSearchHandler({ holder, callback })
	const geneSearchInput: any = holder
		.select('[data-testid="sjpp-genevariant-geneSearchDiv"]')
		.select('input[type="search"]')
		.node()
	// gene name input
	geneSearchInput.value = 'TP53'
	geneSearchInput.dispatchEvent(new KeyboardEvent('keyup', { key: 'Enter', code: 'Enter', bubbles: true }))
	await sleep(100)
	test.equal(tw.term.type, 'geneVariant', 'term.type should be geneVariant')
	test.equal(tw.q.type, 'predefined-groupset', 'q.type should be predefined-groupset')
	test.equal(tw.q.predefined_groupset_idx, 0, 'q.predefined_groupset_idx should be 0')
	test.equal(tw.term.genes.length, 1, 'term.genes[] should have length of 1')
	test.deepEqual(
		tw.term.genes[0],
		{ kind: 'gene', id: 'TP53', gene: 'TP53', name: 'TP53', type: 'geneVariant' },
		'term.genes[0] should have expected structure'
	)
	if (test['_ok']) holder.remove()
	test.end()
})

tape('Coordinate input', async test => {
	let tw
	const callback = _tw => {
		tw = _tw
	}
	const holder = getHolder()
	await initializeSearchHandler({ holder, callback })
	const geneSearchInput: any = holder
		.select('[data-testid="sjpp-genevariant-geneSearchDiv"]')
		.select('input[type="search"]')
		.node()
	test.equal(geneSearchInput.placeholder, 'Gene, position', 'should offer to search a gene or a position')
	const singleGeneLabel = holder
		.select('[data-testid="sjpp-genevariant-genesetTypeRadios"]')
		.selectAll('label')
		.filter((d: any) => d.value == 'single')
		.text()
		.trim() // past the &nbsp; that make_radios() puts before a label
	test.equal(singleGeneLabel, 'Single gene or region', 'should name a region in the single gene input type')
	geneSearchInput.value = 'chr17:7661779-7687538'
	geneSearchInput.dispatchEvent(new KeyboardEvent('keyup', { key: 'Enter', code: 'Enter', bubbles: true }))
	// Enter looks the input up as a gene before trying it as a coordinate, which takes a request
	for (let i = 0; i < 100 && !tw; i++) await sleep(50)
	test.equal(tw?.term.type, 'geneVariant', 'term.type should be geneVariant')
	test.equal(tw?.term.name, 'chr17:7661779-7687538', 'term.name should be the coordinate as typed')
	test.deepEqual(
		tw?.term.genes,
		[
			{
				kind: 'coord',
				chr: 'chr17',
				start: 7661778,
				stop: 7687538,
				name: 'chr17:7661779-7687538',
				type: 'geneVariant'
			}
		],
		'term.genes[] should have the region, with a 0-based start'
	)
	test.equal(tw?.q.type, 'predefined-groupset', 'q.type should be predefined-groupset')
	if (test['_ok']) holder.remove()
	test.end()
})

tape('Coordinate input is not offered where the dataset cannot query a region', async test => {
	const holder = getHolder()
	// snvindel, the mutation type selected first, takes no region
	await initializeSearchHandler({ holder, vocabApi: getVocabApiByMethods({ snvindel: ['gene'] }) })
	const { placeholder, label } = getSingleInputState(holder)
	test.equal(placeholder, 'Gene', 'should only offer to search a gene')
	test.equal(label, 'Single Gene', 'should only name a gene in the single gene input type')
	if (test['_ok']) holder.remove()
	test.end()
})

tape('Coordinate input follows the mutation type', async test => {
	const holder = getHolder()
	/* gdc-like: snvindel takes a region, while cnv is gene-level, see getGvQueryMethods() in the
	server. svfusion takes no region either, like a dataset with svfusion.byname */
	const handler = await initializeSearchHandler({
		holder,
		vocabApi: getVocabApiByMethods({ cnv: ['gene'], svfusion: ['gene'] })
	})
	const mutationTypeRadios = holder
		.select('[data-testid="sjpp-genevariant-mutationTypeRadios"]')
		.selectAll('input[type="radio"]')
		.nodes() as HTMLInputElement[]
	// make_radios() disables the radios until its callback resolves, so each click waits for that
	const clickMutationType = async dt => {
		mutationTypeRadios[handler.mutationTypeTerms.findIndex((t: any) => t.dt == dt)].click()
		await sleep(0)
	}
	const regionState = { placeholder: 'Gene, position', label: 'Single gene or region' }
	const geneState = { placeholder: 'Gene', label: 'Single Gene' }
	test.deepEqual(getSingleInputState(holder), regionState, 'SNV/indel should take a region')

	await clickMutationType(dtcnv)
	test.deepEqual(getSingleInputState(holder), geneState, 'CNV should only take a gene')

	await clickMutationType(dtsnvindel)
	test.deepEqual(getSingleInputState(holder), regionState, 'SNV/indel should take a region again')

	// with the gene set input shown, the single gene input type is relabeled, and the gene set
	// input is kept rather than replaced by a gene search box
	const genesetRadio: any = holder.select('[data-testid="sjpp-genevarianttermdbhandler-geneset"]').node()
	genesetRadio.click()
	await sleep(0)
	await clickMutationType(dtfusionrna)
	test.equal(getSingleInputState(holder).label, 'Single Gene', 'Fusion should only name a gene')
	test.equal(
		holder.select('[data-testid="sjpp-genevariant-geneSearchDiv"]').select('.sja_genesetinput').size(),
		1,
		'should keep the gene set input'
	)
	if (test['_ok']) holder.remove()
	test.end()
})

tape('Matrix coordinate input needs every dt to take a region', async test => {
	const cases: [{ [query: string]: string[] }, string, string][] = [
		[{}, 'Gene, position', 'should take a region where every dt does'],
		[{ cnv: ['gene'] }, 'Gene', 'should only take a gene where any dt does']
	]
	for (const [methodsByQuery, placeholder, message] of cases) {
		const holder = getHolder()
		await initializeSearchHandler({
			holder,
			vocabApi: getVocabApiByMethods(methodsByQuery),
			usecase: { target: 'matrix' }
		})
		const geneSearchInput: any = holder.select('input[type="search"]').node()
		test.equal(geneSearchInput.placeholder, placeholder, message)
		if (test['_ok']) holder.remove()
	}
	test.end()
})

tape('Change mutation type', async test => {
	let tw
	const callback = _tw => {
		tw = _tw
	}
	const holder = getHolder()
	const handler = await initializeSearchHandler({ holder, callback })
	const mutationTypeRadiosDiv = holder.select('[data-testid="sjpp-genevariant-mutationTypeRadios"]')
	const mutationTypeRadios = mutationTypeRadiosDiv.selectAll('input[type="radio"]')
	// select CNV mutation type
	const cnvMutationTypeIdx = handler.mutationTypeTerms.findIndex((term: any) => term.dt == dtcnv)
	const cnvRadio: any = mutationTypeRadios.nodes()[cnvMutationTypeIdx]
	cnvRadio.click()
	// verify gene set option is hidden for CNV
	const inputTypeRadiosDiv = holder.select('[data-testid="sjpp-genevariant-genesetTypeRadios"]')
	const geneSetDiv = inputTypeRadiosDiv.selectAll('div').filter((d: any) => d.value == 'geneset')
	test.equal(geneSetDiv.style('display'), 'none', 'Gene set option should be hidden for CNV')
	// enter gene to search
	const geneSearchInput: any = holder
		.select('[data-testid="sjpp-genevariant-geneSearchDiv"]')
		.select('input[type="search"]')
		.node()
	geneSearchInput.value = 'TP53'
	geneSearchInput.dispatchEvent(new KeyboardEvent('keyup', { key: 'Enter', code: 'Enter', bubbles: true }))
	await sleep(100)
	test.equal(
		tw.q.predefined_groupset_idx,
		handler.mutationTypeTerms[cnvMutationTypeIdx].childTermIdx,
		'q.predefined_groupset_idx should map the CNV mutation type to its child term'
	)
	if (test['_ok']) holder.remove()
	test.end()
})

tape('Gene set input', async test => {
	let tw
	const callback = _tw => {
		tw = _tw
	}
	const holder = getHolder()
	await initializeSearchHandler({ holder, callback })
	const inputTypeRadiosDiv = holder.select('[data-testid="sjpp-genevariant-genesetTypeRadios"]')
	const inputTypeRadios = inputTypeRadiosDiv.selectAll('input[type="radio"]')
	const secondRadio: any = inputTypeRadios.nodes()[1]
	secondRadio.click()
	const geneSearchInput: any = holder
		.select('[data-testid="sjpp-genevariant-geneSearchDiv"]')
		.select('input[type="search"]')
		.node()
	geneSearchInput.value = 'TP53'
	geneSearchInput.dispatchEvent(new KeyboardEvent('keyup', { key: 'Enter', code: 'Enter', bubbles: true }))
	await sleep(100) // wait for dispatch event
	geneSearchInput.value = 'KRAS'
	geneSearchInput.dispatchEvent(new KeyboardEvent('keyup', { key: 'Enter', code: 'Enter', bubbles: true }))
	const buttons = holder.select('[data-testid="sjpp-genevariant-geneSearchDiv"]').selectAll('button').nodes()
	const submitButton: any = buttons.find((btn: any) => btn.textContent.trim() === 'Submit')
	await sleep(100) // wait until submit button is enabled
	submitButton.click()
	await sleep(100) // wait until tw is populated
	test.equal(tw.term.genes.length, 2, 'term.genes[] should have length of 2')
	test.equal(tw.term.name, 'TP53, KRAS', 'term.name should concatenate gene names')
	if (test['_ok']) holder.remove()
	test.end()
})

tape('Gene set input - custom name', async test => {
	let tw
	const callback = _tw => {
		tw = _tw
	}
	const holder = getHolder()
	await initializeSearchHandler({ holder, callback })
	const inputTypeRadiosDiv = holder.select('[data-testid="sjpp-genevariant-genesetTypeRadios"]')
	const inputTypeRadios = inputTypeRadiosDiv.selectAll('input[type="radio"]')
	const secondRadio: any = inputTypeRadios.nodes()[1]
	secondRadio.click()
	const geneSearchInput: any = holder
		.select('[data-testid="sjpp-genevariant-geneSearchDiv"]')
		.select('input[type="search"]')
		.node()
	geneSearchInput.value = 'TP53'
	geneSearchInput.dispatchEvent(new KeyboardEvent('keyup', { key: 'Enter', code: 'Enter', bubbles: true }))
	await sleep(100) // wait for dispatch event
	geneSearchInput.value = 'KRAS'
	geneSearchInput.dispatchEvent(new KeyboardEvent('keyup', { key: 'Enter', code: 'Enter', bubbles: true }))
	await sleep(100) // wait for dispatch event
	const nameInput: any = holder.select('[data-testid="sja_genesetinput_name"]').node()
	nameInput.value = 'Test gene set'
	const buttons = holder.select('[data-testid="sjpp-genevariant-geneSearchDiv"]').selectAll('button').nodes()
	const submitButton: any = buttons.find((btn: any) => btn.textContent.trim() === 'Submit')
	await sleep(100) // wait until submit button is enabled
	submitButton.click()
	await sleep(100) // wait until tw is populated
	test.equal(tw.term.genes.length, 2, 'term.genes[] should have length of 2')
	test.equal(tw.term.name, 'Test gene set', 'term.name should be custom name')
	if (test['_ok']) holder.remove()
	test.end()
})

/* the settings a mass store remembers for a gene, see remember_gvq() in client/mass/store.ts.
Supplied through a derived vocabApi, so that the shared one is left alone */
function getVocabApiWithRememberedQ(lst) {
	return Object.assign(Object.create(vocabApi), { getGvQLst: () => structuredClone(lst) })
}

function getVocabApiWithSampleTypes() {
	const termdbConfig = structuredClone(vocabApi.termdbConfig)
	termdbConfig.sampleTypes = {
		1: { name: 'Primary', plural_name: 'Primary tumors' },
		2: { name: 'Relapse', plural_name: 'Relapses' }
	}
	termdbConfig.assayAvailability ??= { byDt: {} }
	termdbConfig.assayAvailability.byDt ??= {}
	termdbConfig.assayAvailability.byDt[dtsnvindel] = {
		...termdbConfig.assayAvailability.byDt[dtsnvindel],
		bySampleType: { 1: { hasSamples: true }, 2: { hasSamples: true } }
	}
	delete termdbConfig.assayAvailability.byDt[dtsnvindel].byOrigin
	termdbConfig.assayAvailability.byDt[dtcnv] = {
		...termdbConfig.assayAvailability.byDt[dtcnv],
		bySampleType: { 1: { hasSamples: true } }
	}
	termdbConfig.queries.snvindel = { ...termdbConfig.queries.snvindel, mafFilter: true }
	termdbConfig.queries.cnv = { ...termdbConfig.queries.cnv, cnvGainCutoff: 1 }
	return Object.assign(Object.create(vocabApi), { termdbConfig })
}

function getVocabApiWithOrigins() {
	const termdbConfig = structuredClone(vocabApi.termdbConfig)
	termdbConfig.sampleTypes = {
		1: { name: 'Primary', plural_name: 'Primary tumors' },
		2: { name: 'Relapse', plural_name: 'Relapses' },
		3: { name: 'Normal', plural_name: 'Normals' }
	}
	termdbConfig.assayAvailability ??= { byDt: {} }
	termdbConfig.assayAvailability.byDt ??= {}
	termdbConfig.assayAvailability.byDt[dtsnvindel] = {
		byOrigin: {
			germline: {
				label: 'Inherited',
				bySampleType: { 2: { hasSamples: true }, 3: { hasSamples: true } }
			},
			somatic: {
				label: 'Tumor acquired',
				bySampleType: { 1: { hasSamples: true }, 2: { hasSamples: true } }
			}
		}
	}
	termdbConfig.assayAvailability.byDt[dtcnv] = {
		bySampleType: { 1: { hasSamples: true } }
	}
	return Object.assign(Object.create(vocabApi), { termdbConfig })
}

tape('Origins are selected separately from mutation type', async test => {
	let tw
	const holder = getHolder()
	const handler = await initializeSearchHandler({
		holder,
		callback: _tw => (tw = _tw),
		vocabApi: getVocabApiWithOrigins()
	})

	const snvindelMutationTypes = handler.mutationTypeTerms.filter((term: any) => term.dt == dtsnvindel)
	test.equal(snvindelMutationTypes.length, 1, 'should offer one mutation type for an origin-split dt')
	test.equal(snvindelMutationTypes[0].name, 'SNV/indel', 'should omit origin from its label')
	const byOrigin = handler.opts.app.vocabApi.termdbConfig.assayAvailability.byDt[dtsnvindel].byOrigin
	byOrigin.unsupported = {}
	test.throws(() => handler.getQueryOrigins(), /unknown origin 'unsupported'/, 'should reject an unrecognized origin')
	delete byOrigin.unsupported
	test.equal(
		handler.term.childTerms.filter((term: any) => term.dt == dtsnvindel).length,
		1,
		'should create one child term for an origin-split dt'
	)
	test.equal(
		handler.term.childTerms.find((term: any) => term.dt == dtsnvindel).origin,
		undefined,
		'should omit child origin'
	)

	const originCheckboxes = holder.selectAll<HTMLInputElement, unknown>('.sjpp-genesearch-origin-checkboxes input')
	test.equal(originCheckboxes.size(), 2, 'should render the available origins')
	test.deepEqual(
		holder
			.selectAll<HTMLSpanElement, unknown>('.sjpp-genesearch-origin-checkboxes span')
			.nodes()
			.map(node => node.textContent),
		['Tumor acquired', 'Inherited'],
		'should use configured origin labels'
	)
	test.ok(
		originCheckboxes.nodes().every((checkbox: any) => checkbox.checked),
		'should select all origins by default'
	)
	test.equal(
		holder.selectAll('.sjpp-genesearch-sampletype-checkboxes input').size(),
		3,
		'should show the union of sample types across selected origins'
	)

	await pickGene(holder)
	test.deepEqual(tw.q.origins, ['somatic', 'germline'], 'should seed every origin when all are selected')
	test.equal(tw.q.originLabel, '', 'should use an empty label when all origins are selected')

	originCheckboxes.nodes()[0].click()
	test.deepEqual(handler.getSelectedOrigins(), ['germline'], 'should retain the checked origin')
	test.deepEqual(handler.getQuerySampleTypes(), [2, 3], 'should refresh sample types from the checked origin')
	test.equal(
		holder.selectAll('.sjpp-genesearch-sampletype-checkboxes input').size(),
		2,
		'should rerender the sample type choices'
	)
	test.equal(
		originCheckboxes.nodes()[1].parentElement?.title,
		'At least one origin must be selected',
		'should identify the last checked origin'
	)
	originCheckboxes.nodes()[1].click()
	test.equal(originCheckboxes.nodes()[1].checked, true, 'should prevent unchecking the last origin')

	holder.selectAll<HTMLInputElement, unknown>('.sjpp-genesearch-sampletype-checkboxes input').nodes()[0].click()
	await pickGene(holder)
	test.deepEqual(tw.q.origins, ['germline'], 'should seed the selected origins on the q')
	test.equal(tw.q.originLabel, 'Inherited', 'should name the selected origin subset')
	test.deepEqual(tw.term.sampleTypes, [3], 'should submit selected sample types available to the selected origin')
	test.equal(tw.term.sampleTypeLabel, 'Normals', 'should name the selected sample type subset')
	test.equal(tw.term.name, 'TP53', 'should not append labels to the term name')

	const cnvMutationTypeIdx = handler.mutationTypeTerms.findIndex((term: any) => term.dt == dtcnv)
	const cnvRadio: any = holder
		.select('[data-testid="sjpp-genevariant-mutationTypeRadios"]')
		.selectAll('input[type="radio"]')
		.nodes()[cnvMutationTypeIdx]
	cnvRadio.click()
	test.equal(
		holder.selectAll('.sjpp-genesearch-origin-checkboxes input').size(),
		0,
		'should hide origins for a dt without origin availability'
	)
	await pickGene(holder, 'KRAS')
	test.equal(tw.q.origins, undefined, 'should clear a stale origin seed before submission')
	test.equal(tw.q.originLabel, '', 'should use an empty origin label when origins are not available')

	if (test['_ok']) holder.remove()
	test.end()
})

tape('Sample types are derived from current assay availability', async test => {
	const holder = getHolder()
	const handler = await initializeSearchHandler({ holder, vocabApi: getVocabApiWithSampleTypes() })
	test.deepEqual(handler.getQuerySampleTypes(), [1, 2], 'should return available SNV/indel sample types')

	delete handler.opts.app.vocabApi.termdbConfig.assayAvailability.byDt[dtsnvindel].bySampleType
	test.equal(handler.getQuerySampleTypes(), undefined, 'should not retain sample types after availability is removed')

	if (test['_ok']) holder.remove()
	test.end()
})

tape('Sample types are intersected for a multi-DT mutation type', async test => {
	const holder = getHolder()
	const handler = await initializeSearchHandler({ holder, vocabApi: getVocabApiWithSampleTypes() })
	const allelicRadio: any = holder
		.select('[data-testid="sjpp-genevariant-mutationTypeRadios"]')
		.selectAll('input[type="radio"]')
		.nodes()
		.slice(-1)[0]
	allelicRadio.click()
	test.deepEqual(handler.getQuerySampleTypes(), [1], 'should return only sample types available for SNV/indel and CNV')

	if (test['_ok']) holder.remove()
	test.end()
})

tape('Sample type selection is reset when changing to a mutation type with a single sample type', async test => {
	let tw
	const holder = getHolder()
	const handler = await initializeSearchHandler({
		holder,
		callback: _tw => (tw = _tw),
		vocabApi: getVocabApiWithSampleTypes()
	})
	const sampleTypeCheckboxes: any = holder.selectAll('.sjpp-genesearch-sampletype-checkboxes input')
	test.equal(sampleTypeCheckboxes.size(), 2, 'should render sample type choices for SNV/indel')
	sampleTypeCheckboxes.nodes()[0].checked = false
	await pickGene(holder)
	test.deepEqual(tw.term.sampleTypes, [2], 'should submit the selected sample type')

	const cnvMutationTypeIdx = handler.mutationTypeTerms.findIndex((term: any) => term.dt == dtcnv)
	const cnvRadio: any = holder
		.select('[data-testid="sjpp-genevariant-mutationTypeRadios"]')
		.selectAll('input[type="radio"]')
		.nodes()[cnvMutationTypeIdx]
	cnvRadio.click()
	const cnvCheckboxes = holder
		.selectAll<HTMLInputElement, unknown>('.sjpp-genesearch-sampletype-checkboxes input')
		.nodes()
	test.deepEqual(
		cnvCheckboxes.map(checkbox => [checkbox.value, checkbox.checked, checkbox.disabled]),
		[['1', true, true]],
		'should replace stale sample type choices with the only CNV sample type, checked and disabled'
	)
	await pickGene(holder, 'KRAS')
	test.deepEqual(tw.term.sampleTypes, [1], 'should carry the only available CNV sample type')

	if (test['_ok']) holder.remove()
	test.end()
})

tape('Sample type label is empty for all types and names a selected subset', async test => {
	let tw
	const holder = getHolder()
	await initializeSearchHandler({
		holder,
		callback: _tw => (tw = _tw),
		vocabApi: getVocabApiWithSampleTypes()
	})

	await pickGene(holder)
	test.equal(tw.term.sampleTypeLabel, '', 'should use an empty label when all sample types are selected')

	holder.selectAll<HTMLInputElement, unknown>('.sjpp-genesearch-sampletype-checkboxes input').nodes()[0].click()
	await pickGene(holder)
	test.equal(tw.term.sampleTypeLabel, 'Relapses', 'should name the selected sample type subset')
	test.equal(tw.term.name, 'TP53', 'should not append the sample type label to the term name')

	if (test['_ok']) holder.remove()
	test.end()
})

/* The initial selection writes sampleTypes to the handler term. A remembered setting on the
next selection exercises the "Continue with ..." path, which must replace those values. */
tape('Continuing past remembered settings does not retain sample types from another mutation type', async test => {
	let tw
	const holder: any = getHolder()
	const sampleTypeVocabApi = getVocabApiWithSampleTypes()
	const vocabApiWithRememberedKrasQ = Object.assign(Object.create(sampleTypeVocabApi), {
		getGvQLst: (term: any) => (term.name == 'KRAS' ? structuredClone(rememberedLst) : [])
	})
	const handler = await initializeSearchHandler({
		holder,
		callback: _tw => (tw = _tw),
		vocabApi: vocabApiWithRememberedKrasQ,
		keepsQ: true
	})
	holder.selectAll('.sjpp-genesearch-sampletype-checkboxes input').nodes()[0].checked = false
	await pickGene(holder)
	test.deepEqual(tw.term.sampleTypes, [2], 'should submit the selected SNV/indel sample type')

	const cnvMutationTypeIdx = handler.mutationTypeTerms.findIndex((term: any) => term.dt == dtcnv)
	const cnvRadio: any = holder
		.select('[data-testid="sjpp-genevariant-mutationTypeRadios"]')
		.selectAll('input[type="radio"]')
		.nodes()[cnvMutationTypeIdx]
	cnvRadio.click()
	await pickGene(holder, 'KRAS')
	const continueWithCnv: any = holder
		.selectAll('.sja_menuoption')
		.nodes()
		.find((option: any) => option.textContent == `Continue with ${handler.mutationTypeTerms[cnvMutationTypeIdx].name}`)
	continueWithCnv.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
	await sleep(100)
	test.deepEqual(tw.term.sampleTypes, [1], 'should not retain the prior SNV/indel sample type')

	if (test['_ok']) holder.remove()
	test.end()
})

/* a grouping of the first mutation type of this dataset, SNV/indel (somatic), as it is
remembered: a customset whose group filter carries the dt term of each tvs */
function getRememberedQ(name) {
	return {
		type: 'custom-groupset',
		customset: {
			groups: [
				{
					name,
					filter: {
						type: 'tvslst',
						join: '',
						in: true,
						lst: [{ type: 'tvs', tvs: { term: { id: 'snvindel_somatic', dt: dtsnvindel, origin: 'somatic' } } }]
					}
				}
			]
		}
	}
}

const rememberedLst = [
	{ label: 'TP53 missense', q: getRememberedQ('TP53 missense') },
	{ label: 'TP53 truncating', q: getRememberedQ('TP53 truncating') }
]

async function pickGene(holder, gene = 'TP53') {
	const geneSearchInput: any = holder
		.select('[data-testid="sjpp-genevariant-geneSearchDiv"]')
		.select('input[type="search"]')
		.node()
	geneSearchInput.value = gene
	geneSearchInput.dispatchEvent(new KeyboardEvent('keyup', { key: 'Enter', code: 'Enter', bubbles: true }))
	await sleep(100)
}

tape('Remembered settings are offered for the picked gene', async test => {
	let tw
	const holder = getHolder()
	await initializeSearchHandler({
		holder,
		callback: _tw => (tw = _tw),
		vocabApi: getVocabApiWithRememberedQ(rememberedLst),
		keepsQ: true,
		// as client/plots/summarizeMutationSurvival.ts supplies it
		msg: 'Hit ENTER to launch plot.'
	})
	await pickGene(holder)

	test.equal(tw, undefined, 'should not apply the mutation type while the settings are offered')
	const msgDiv: any = holder
		.selectAll('div')
		.nodes()
		.find((n: any) => n.textContent == 'Hit ENTER to launch plot.')
	test.equal(msgDiv?.style.display, 'none', 'should hide a caller message that no longer describes what happens')
	const remembered = holder.selectAll('[data-testid="sjpp-genevariant-rememberedQ"]')
	test.equal(remembered.size(), 2, 'should offer both remembered settings')
	test.deepEqual(
		remembered.nodes().map((n: any) => n.textContent),
		['TP53 missense', 'TP53 truncating'],
		'should label each by its remembered label'
	)
	const options: any[] = holder.selectAll('.sja_menuoption').nodes()
	test.equal(options.length, 3, 'should offer a way to continue with the mutation type instead')
	test.ok(
		options.every((n: any) => n.getAttribute('tabindex') == '0'),
		'should make every option keyboard focusable'
	)
	test.equal(document.activeElement, options[0], 'should focus the most recent setting')

	// arrowing moves within the options and wraps, so focus cannot leave them by accident
	options[0].dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }))
	test.equal(document.activeElement, options[1], 'should move focus down')
	options[1].dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }))
	test.equal(document.activeElement, options[0], 'should move focus up')
	options[0].dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }))
	test.equal(document.activeElement, options[2], 'should wrap to the last option')

	/* activating on keydown and not keyup: the gene above is picked by pressing Enter in the
	search box, whose keyup would otherwise land on the option focused here */
	options[2].dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
	await sleep(100)
	test.equal(tw?.q?.type, 'predefined-groupset', 'should continue with the mutation type on Enter')

	if (test['_ok']) holder.remove()
	test.end()
})

tape('Remembered settings are applied on Enter', async test => {
	let tw
	const holder = getHolder()
	await initializeSearchHandler({
		holder,
		callback: _tw => (tw = _tw),
		vocabApi: getVocabApiWithRememberedQ(rememberedLst),
		keepsQ: true
	})
	await pickGene(holder)

	const first: any = holder.selectAll('[data-testid="sjpp-genevariant-rememberedQ"]').nodes()[0]
	first.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
	await sleep(100)
	test.equal(tw.q.type, 'custom-groupset', 'should apply the remembered q')
	test.deepEqual(
		tw.q.customset.groups.map((g: any) => g.name),
		['TP53 missense'],
		'should apply the groups of the setting that was focused'
	)
	test.equal(tw.term.name, 'TP53', 'should apply it to the gene that was picked')
	test.equal(
		holder.select('[data-testid="sjpp-genevariant-rememberedQ"]').empty(),
		true,
		'should clear the offered settings once one is applied'
	)
	if (test['_ok']) holder.remove()
	test.end()
})

tape('Applying remembered settings applies the selected sample type', async test => {
	let tw
	const holder: any = getHolder()
	const sampleTypeVocabApi = getVocabApiWithSampleTypes()
	await initializeSearchHandler({
		holder,
		callback: _tw => (tw = _tw),
		vocabApi: Object.assign(Object.create(sampleTypeVocabApi), {
			getGvQLst: () => structuredClone(rememberedLst)
		}),
		keepsQ: true
	})
	holder.selectAll('.sjpp-genesearch-sampletype-checkboxes input').nodes()[0].checked = false
	await pickGene(holder)

	const first: any = holder.selectAll('[data-testid="sjpp-genevariant-rememberedQ"]').nodes()[0]
	first.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
	await sleep(100)
	test.deepEqual(tw.term.sampleTypes, [2], 'should apply the selected sample type with the remembered q')

	if (test['_ok']) holder.remove()
	test.end()
})

tape('Remembered settings of another mutation type do not lead', async test => {
	let tw
	const holder = getHolder()
	const handler = await initializeSearchHandler({
		holder,
		callback: _tw => (tw = _tw),
		vocabApi: getVocabApiWithRememberedQ(rememberedLst),
		keepsQ: true
	})
	// the settings above group SNV/indel (somatic) variants, so select CNV instead
	const cnvMutationTypeIdx = handler.mutationTypeTerms.findIndex((term: any) => term.dt == dtcnv)
	const cnvRadio: any = holder
		.select('[data-testid="sjpp-genevariant-mutationTypeRadios"]')
		.selectAll('input[type="radio"]')
		.nodes()[cnvMutationTypeIdx]
	cnvRadio.click()
	await pickGene(holder)

	const options: any[] = holder.selectAll('.sja_menuoption').nodes()
	test.deepEqual(
		options.map((n: any) => n.textContent),
		['Continue with CNV', 'TP53 missense', 'TP53 truncating'],
		'should lead with the selected mutation type, followed by the settings of other mutation types'
	)
	test.equal(document.activeElement, options[0], 'should focus the way to continue with the mutation type')

	options[0].dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
	await sleep(100)
	test.equal(
		tw?.q?.predefined_groupset_idx,
		handler.mutationTypeTerms[cnvMutationTypeIdx].childTermIdx,
		'should continue with the selected mutation type on Enter'
	)

	if (test['_ok']) holder.remove()
	test.end()
})

tape('Remembered settings are cleared on changing the mutation type', async test => {
	let tw
	const holder = getHolder()
	const handler = await initializeSearchHandler({
		holder,
		callback: _tw => (tw = _tw),
		vocabApi: getVocabApiWithRememberedQ(rememberedLst),
		keepsQ: true,
		msg: 'Hit ENTER to launch plot.'
	})
	await pickGene(holder)
	test.equal(holder.selectAll('.sja_menuoption').size(), 3, 'should offer the settings of the picked gene')

	// the options were offered against the mutation type selected above, so they no longer apply
	const cnvMutationTypeIdx = handler.mutationTypeTerms.findIndex((term: any) => term.dt == dtcnv)
	const cnvRadio: any = holder
		.select('[data-testid="sjpp-genevariant-mutationTypeRadios"]')
		.selectAll('input[type="radio"]')
		.nodes()[cnvMutationTypeIdx]
	cnvRadio.click()
	await sleep(100)

	test.equal(holder.selectAll('.sja_menuoption').size(), 0, 'should clear the offered settings')
	test.equal(tw, undefined, 'should not apply anything on its own')
	const msgDiv: any = holder
		.selectAll('div')
		.nodes()
		.find((n: any) => n.textContent == 'Hit ENTER to launch plot.')
	test.equal(msgDiv?.style.display, 'block', 'should put back the caller message that describes picking a gene again')

	// the gene is picked again, now against the mutation type that was just selected
	await pickGene(holder)
	const options: any[] = holder.selectAll('.sja_menuoption').nodes()
	test.equal(
		options[0]?.textContent,
		'Continue with CNV',
		'should offer the settings against the mutation type now selected'
	)

	if (test['_ok']) holder.remove()
	test.end()
})

tape('Remembered settings are cleared on changing the input type', async test => {
	let tw
	const holder = getHolder()
	await initializeSearchHandler({
		holder,
		callback: _tw => (tw = _tw),
		vocabApi: getVocabApiWithRememberedQ(rememberedLst),
		keepsQ: true
	})
	await pickGene(holder)
	test.equal(holder.selectAll('.sja_menuoption').size(), 3, 'should offer the settings of the picked gene')

	// the gene input is rebuilt empty, so the settings offered for the gene it held no longer apply
	const geneSetRadio: any = holder
		.select('[data-testid="sjpp-genevariant-genesetTypeRadios"]')
		.selectAll('input[type="radio"]')
		.nodes()[1]
	geneSetRadio.click()
	await sleep(100)

	test.equal(holder.selectAll('.sja_menuoption').size(), 0, 'should clear the offered settings')
	test.equal(tw, undefined, 'should not apply anything on its own')

	if (test['_ok']) holder.remove()
	test.end()
})

tape('Remembered settings are not offered where the q would be dropped', async test => {
	let tw
	const holder = getHolder()
	// a consumer that keeps only the term{}, see keepsQ in client/termdb/TermTypeSearch.ts
	await initializeSearchHandler({
		holder,
		callback: _tw => (tw = _tw),
		vocabApi: getVocabApiWithRememberedQ(rememberedLst)
	})
	await pickGene(holder)

	test.equal(
		holder.select('[data-testid="sjpp-genevariant-rememberedQ"]').empty(),
		true,
		'should offer no remembered setting'
	)
	test.equal(tw.q.type, 'predefined-groupset', 'should apply the mutation type directly')
	if (test['_ok']) holder.remove()
	test.end()
})
