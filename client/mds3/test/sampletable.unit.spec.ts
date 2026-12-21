import tape from 'tape'
import { value2urlsOrText, samples2columnsRows } from '../sampletable'

/***
test sections:

value2urlsOrText()
samples2columnsRows(): the alias column
*/

tape('\n', test => {
	test.comment('-***- sampletable unit-***-')
	test.end()
})

tape('value2urlsOrText()', test => {
	// number, no url
	test.equal(value2urlsOrText(123, {}), 123, 'should return value as-is if no baseURL or pmidOrDoi')
	// text, no url
	test.equal(value2urlsOrText('abc', {}), 'abc', 'should return value as-is if no baseURL or pmidOrDoi')
	//  array, no url
	test.equal(value2urlsOrText(['a', 'b'], {}), 'a<br>b', 'should join array with <br> if no baseURL or pmidOrDoi')
	// single baseURL
	test.equal(
		value2urlsOrText('abc', { baseURL: 'https://example.com/' }),
		'<a href=https://example.com/abc target=_blank>abc</a>',
		'should return single link when baseURL is defined and value is string'
	)
	// multiple baseURL
	test.equal(
		value2urlsOrText(['x', 'y'], { baseURL: 'https://example.com/' }),
		'<a href=https://example.com/x target=_blank>x</a><br><a href=https://example.com/y target=_blank>y</a>',
		'should return multiple links joined by <br> when baseURL is defined and value is array'
	)
	// single doi
	test.equal(
		value2urlsOrText('doi: 10.1000/xyz', { pmidOrDoi: true }),
		'<a href=https://doi.org/10.1000/xyz target=_blank>doi: 10.1000/xyz</a>',
		'should generate DOI link'
	)
	// single pmid as string
	test.equal(
		value2urlsOrText('12345678', { pmidOrDoi: true }),
		'<a href=https://pubmed.ncbi.nlm.nih.gov/12345678 target=_blank>12345678</a>',
		'should generate PubMed link from numeric string'
	)
	// single pmid as number (TSV/JSON parsers commonly hand us integers)
	test.equal(
		value2urlsOrText(12345678, { pmidOrDoi: true }),
		'<a href=https://pubmed.ncbi.nlm.nih.gov/12345678 target=_blank>12345678</a>',
		'should generate PubMed link from number value'
	)
	// mixed pmid and doi
	test.equal(
		value2urlsOrText(['doi: 10.1/abc', '87654321'], { pmidOrDoi: true }),
		'<a href=https://doi.org/10.1/abc target=_blank>doi: 10.1/abc</a><br><a href=https://pubmed.ncbi.nlm.nih.gov/87654321 target=_blank>87654321</a>',
		'should handle mixed array of DOI and PMID'
	)
	// non-citation string (e.g. "unpublished") -- plain text, no link
	test.equal(
		value2urlsOrText('unpublished', { pmidOrDoi: true }),
		'unpublished',
		'should render non-citation string as plain text'
	)
	// mixed pmid and "unpublished"
	test.equal(
		value2urlsOrText(['12345678', 'unpublished'], { pmidOrDoi: true }),
		'<a href=https://pubmed.ncbi.nlm.nih.gov/12345678 target=_blank>12345678</a><br>unpublished',
		'should mix PMID link with plain-text non-citation value'
	)
	// HTML-injection attempt in a non-citation value -- must be escaped
	test.equal(
		value2urlsOrText('<script>alert(1)</script>', { pmidOrDoi: true }),
		'&lt;script&gt;alert(1)&lt;/script&gt;',
		'should HTML-escape non-citation values to prevent injection'
	)
	// DOI with characters that need URL-encoding in href and HTML-escaping in link text
	test.equal(
		value2urlsOrText('doi: 10.1/<bad>&"', { pmidOrDoi: true }),
		'<a href=https://doi.org/10.1/%3Cbad%3E%26%22 target=_blank>doi: 10.1/&lt;bad&gt;&amp;&quot;</a>',
		'should URL-encode DOI path segments and HTML-escape the link text'
	)
	test.end()
})

tape('samples2columnsRows(): the alias column', async test => {
	// a track of a dataset without sample view or a url template: the name of a sample is text
	const tk = { mds: { termdbConfig: { variant2samples: {} } } }
	{
		const samples = [{ sample_id: 'S1', sample_aliases: ['A1', 'B 2'] }, { sample_id: 'S2' }]
		const [columns, rows] = await samples2columnsRows(samples, tk, null)
		test.deepEqual(
			columns.map(c => c.label),
			['Sample', 'Alias'],
			'should have the alias column after the sample column when a sample has an alias'
		)
		test.deepEqual(
			rows,
			[
				[{ value: 'S1' }, { value: 'A1, B 2' }],
				[{ value: 'S2' }, { value: '' }]
			],
			'should show the aliases of a sample, and an empty cell for a sample without one'
		)
	}
	{
		const samples = [{ sample_id: 'S1', sample_aliases: [] }, { sample_id: 'S2' }]
		const [columns, rows] = await samples2columnsRows(samples, tk, null)
		test.deepEqual(
			columns.map(c => c.label),
			['Sample'],
			'should not have the alias column when no sample has an alias'
		)
		test.deepEqual(rows, [[{ value: 'S1' }], [{ value: 'S2' }]], 'should only have the cell of the name')
	}
	test.end()
})
