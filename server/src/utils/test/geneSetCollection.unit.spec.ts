import tape from 'tape'
import { getEnrichmentCollection, getGeneSetCollection } from '#src/utils/geneSetCollection.ts'

/*
Tests:
	- getGeneSetCollection: that of the sample view of the dataset, else the hallmark gene sets
	- getEnrichmentCollection: only when the genome offers it to GSEA
*/

const hallmark = 'H: hallmark gene sets'
const withCollection = (geneSetCollection: string) => ({ sampleView: { outliers: { ssGSEA: { geneSetCollection } } } })

tape('getGeneSetCollection()', test => {
	test.equal(getGeneSetCollection(withCollection('C8')), 'C8', 'should be the one of the sample view')
	for (const tdb of [undefined, {}, { sampleView: {} }, { sampleView: { outliers: { ssGSEA: false } } }])
		test.equal(getGeneSetCollection(tdb), hallmark, `should be the default for ${JSON.stringify(tdb)}`)
	test.end()
})

tape('getEnrichmentCollection()', test => {
	const genome = { termdbs: { msigdb: { analysisGenesetGroups: [{ label: '-', value: '-' }, { value: hallmark }] } } }
	test.equal(getEnrichmentCollection({}, genome), hallmark, 'should be the default when the genome offers it')
	test.equal(getEnrichmentCollection(withCollection('C8'), genome), undefined, 'should be none when it does not')
	test.equal(getEnrichmentCollection({}, {}), undefined, 'should be none for a genome without a gene set db')
	test.end()
})
