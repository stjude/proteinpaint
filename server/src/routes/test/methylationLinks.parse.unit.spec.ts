import tape from 'tape'
import {
	parseExpressionLinks,
	linkChromosomes,
	retestLinks,
	inDirection,
	partCounts,
	higherIn,
	mostDifferentGroup,
	otherGenes,
	checkExpressionLinkValues,
	sampleIdsOf
} from '../termdb.methylationLinks.ts'

/*
Tests:
	parseExpressionLinks() reads the rows of a links file
	parseExpressionLinks() takes a file without the optional columns
	parseExpressionLinks() throws on a file it cannot read whole
	linkChromosomes() draws the numbered chromosomes, and another only with a link
	retestLinks() gives the links that hold in the samples, with their values there
	retestLinks() leaves out a covariate that is the same in all of the samples
	higherIn() names the group of a link that carries the difference between two groups
	checkExpressionLinkValues() throws on values that a link cannot be tested with
	otherGenes() lists the other genes that a link's region is linked to
	parseExpressionLinks() reads the columns of a link that a few samples carry
	parseExpressionLinks() reads where a link's region lies for its gene
	inDirection() gives the links of one direction
	partCounts() counts the links at each place of a region for its gene, by direction
	retestLinks() tests a positive link on its own side
	retestLinks() does not test a region with too many missing values, as the scan
	retestLinks() keeps a perfect correlation
	retestLinks() does not test a region whose domain the covariates explain whole, as the scan
	retestLinks() gives no link for a methylation and an expression that the domain explains whole
	parseExpressionLinks() reads a file with Windows line ends
	mostDifferentGroup() names the group in which a link's feature differs by the most
*/

const header = 'chr\tstart\tstop\tgene\trho\tdelta_beta\tscore\tn_cpg\tccre\tdistance'

tape('\n', test => {
	test.comment('-***- termdb/methylationLinks file parsing specs -***-')
	test.end()
})

tape('parseExpressionLinks() reads the rows of a links file', test => {
	const links = parseExpressionLinks(
		[
			header,
			'chr2\t100\t200\tFRZB\t-0.7\t0.5\t0.35\t22\t1\t1350',
			'chr4\t5\t9\tJCHAIN\t-0.4\t-0.1\t-0.04\t3\t0\t0',
			''
		].join('\n')
	)
	test.deepEqual(
		links,
		[
			{
				chr: 'chr2',
				start: 100,
				stop: 200,
				gene: 'FRZB',
				rho: -0.7,
				deltaBeta: 0.5,
				score: 0.35,
				nCpg: 22,
				ccre: true,
				distance: 1350
			},
			{
				chr: 'chr4',
				start: 5,
				stop: 9,
				gene: 'JCHAIN',
				rho: -0.4,
				deltaBeta: -0.1,
				score: -0.04,
				nCpg: 3,
				ccre: false,
				distance: 0
			}
		],
		'should give one link per row, with numbers as numbers and ccre as a boolean'
	)
	test.end()
})

tape('parseExpressionLinks() takes a file without the optional columns', test => {
	const links = parseExpressionLinks(
		'gene\tchr\tstart\tstop\trho\tdelta_beta\tscore\tn_cpg\nFRZB\tchr2\t100\t200\t-0.7\t0.5\t0.35\t22'
	)
	test.deepEqual(
		links,
		[{ chr: 'chr2', start: 100, stop: 200, gene: 'FRZB', rho: -0.7, deltaBeta: 0.5, score: 0.35, nCpg: 22 }],
		'should read the columns by name, and leave out ccre and distance'
	)
	test.end()
})

tape('parseExpressionLinks() reads a file with Windows line ends', test => {
	const links = parseExpressionLinks(
		'gene\tchr\tstart\tstop\trho\tdelta_beta\tscore\tn_cpg\r\nFRZB\tchr2\t100\t200\t-0.7\t0.5\t0.35\t22\r\n'
	)
	test.equal(links[0].nCpg, 22, 'should read the last column of the header and of a row')
	test.end()
})

tape('parseExpressionLinks() throws on a file it cannot read whole', test => {
	const row = 'chr2\t100\t200\tFRZB\t-0.7\t0.5\t0.35\t22\t1\t1350'
	const bad: [string, string, RegExp][] = [
		['a header only', header, /no rows/],
		['a missing column', header.replace('\tscore', '') + '\n' + row, /no score column/],
		['a row with a field missing', header + '\n' + row.replace('\t1350', ''), /line 2: 9 fields, 10 expected/],
		['a value that is not a number', header + '\n' + row.replace('-0.7', 'NA'), /line 2: rho is not a number/],
		['an empty number', header + '\n' + row + '\n' + row.replace('\t22\t', '\t\t'), /line 3: n_cpg is not a number/],
		['a ccre that is not 1 or 0', header + '\n' + row.replace('\t1\t1350', '\ttrue\t1350'), /ccre is not 1 or 0/],
		['a stop before the start', header + '\n' + row.replace('\t200\t', '\t50\t'), /invalid start and stop/]
	]
	for (const [name, text, message] of bad)
		test.throws(() => parseExpressionLinks(text), message, `should throw on ${name}`)
	test.end()
})

tape('linkChromosomes() draws the numbered chromosomes, and another only with a link', test => {
	const majorchr = { chr1: 100, chr2: 90, chrX: 80, chrY: 30 }
	const link = (chr: string) => ({ chr, start: 1, stop: 2, gene: 'A', rho: -0.5, deltaBeta: 0.2, score: 0.1, nCpg: 3 })
	test.deepEqual(
		linkChromosomes(majorchr, [link('chr1')]),
		{ chr1: 100, chr2: 90 },
		'should keep a numbered chromosome without a link, and leave out X and Y without one'
	)
	test.deepEqual(
		Object.keys(linkChromosomes(majorchr, [link('chr1'), link('chrX')])),
		['chr1', 'chr2', 'chrX'],
		'should keep X when it has a link'
	)
	test.end()
})

/* Made-up values of 30 samples: region chr1:100-200 follows gene A downward and has one missing value, region
chr2:10-50 follows gene B upward. The expected numbers are those of the scan's own implementation (Python, with
scipy's ranks) on these values. */
const values = {
	samples: Array.from({ length: 30 }, (_, i) => `s${i}`),
	covariates: [
		{
			name: 'level',
			values: [
				0.6, 0.61, 0.59, 0.56, 0.58, 0.55, 0.6, 0.67, 0.58, 0.57, 0.62, 0.62, 0.61, 0.55, 0.6, 0.63, 0.53, 0.58, 0.5,
				0.54, 0.51, 0.59, 0.54, 0.61, 0.61, 0.59, 0.47, 0.57, 0.6, 0.61
			]
		},
		// every third sample
		{ name: 'group', values: Array.from({ length: 30 }, (_, i) => (i % 3 == 0 ? 1 : 0)) }
	],
	expression: {
		A: [
			5.41, 4.07, 5.25, 2.63, 3.84, 4.61, 6.8, 7.29, 2.35, 3.41, 6.29, 1.02, 4.07, 4.81, 7.51, 6.38, 4.35, 4.26, 4.5,
			8.05, 4.14, 4.39, 5.71, 4.76, 4.61, 2.77, 4.98, 4.11, 7.33, 6.31
		],
		B: [
			3.09, 2.41, 2.88, 1.0, 1.87, 3.36, 0.87, 3.85, 1.25, 3.76, 2.15, 3.78, 3.13, 1.46, 4.25, 4.44, 2.93, 2.73, 2.84,
			2.02, 4.1, 2.46, 2.95, 2.21, 2.37, 1.72, 4.26, 2.85, 3.97, 3.01
		]
	},
	regions: {
		'chr1:100-200': {
			beta: [
				0.39,
				0.59,
				0.4,
				0.65,
				null,
				0.46,
				0.31,
				0.44,
				0.59,
				0.51,
				0.41,
				0.8,
				0.52,
				0.56,
				0.33,
				0.32,
				0.54,
				0.56,
				0.41,
				0.28,
				0.54,
				0.5,
				0.34,
				0.56,
				0.53,
				0.66,
				0.38,
				0.54,
				0.42,
				0.38
			],
			domain: [
				0.52, 0.59, 0.54, 0.52, 0.63, 0.51, 0.6, 0.71, 0.55, 0.56, 0.63, 0.62, 0.54, 0.56, 0.67, 0.56, 0.58, 0.58, 0.47,
				0.64, 0.55, 0.53, 0.54, 0.64, 0.6, 0.62, 0.47, 0.61, 0.67, 0.57
			]
		},
		'chr2:10-50': {
			beta: [
				0.37, 0.34, 0.36, 0.26, 0.3, 0.41, 0.18, 0.42, 0.36, 0.42, 0.29, 0.47, 0.48, 0.22, 0.48, 0.47, 0.31, 0.42, 0.39,
				0.34, 0.44, 0.38, 0.37, 0.34, 0.3, 0.25, 0.55, 0.36, 0.48, 0.4
			],
			domain: [
				0.57, 0.67, 0.61, 0.47, 0.62, 0.6, 0.64, 0.54, 0.53, 0.55, 0.64, 0.47, 0.58, 0.58, 0.56, 0.67, 0.56, 0.54, 0.62,
				0.63, 0.56, 0.55, 0.71, 0.6, 0.51, 0.63, 0.52, 0.54, 0.59, 0.52
			]
		}
	}
}
// as the links file has them: the values of some other set of samples
const link = (chr: string, start: number, stop: number, gene: string) => ({
	...{ chr, start, stop, gene },
	...{ rho: -0.5, deltaBeta: 0.1, score: 0.05, nCpg: 5 }
})
const testLinks = [link('chr1', 100, 200, 'A'), link('chr1', 100, 200, 'B'), link('chr2', 10, 50, 'B')]
const near = (a: number, b: number) => Math.abs(a - b) < 1e-6

tape('retestLinks() gives the links that hold in the samples, with their values there', test => {
	const holding = retestLinks(
		testLinks,
		values,
		values.samples.map((_, i) => i)
	)
	/* Of the three, rho is -0.882461, -0.341457 (one-tailed P 0.041, over 0.05 / 3) and +0.890877 */
	test.deepEqual(
		holding.map(l => `${l.chr} ${l.gene}`),
		['chr1 A'],
		'should give the link with a negative correlation whose P is under 0.05 over the number of links'
	)
	const [l] = holding
	test.true(
		near(l.rho, -0.882461),
		`should give the adjusted rank correlation, with a missing value ranked in the middle: ${l.rho}`
	)
	test.true(
		near(l.deltaBeta, 0.292),
		`should give the difference between the fifths, without the missing value: ${l.deltaBeta}`
	)
	test.true(near(l.score, -l.rho * l.deltaBeta), 'should give the score as minus rho times the difference')
	test.equal(l.nCpg, 5, 'should keep what does not depend on the samples')
	test.equal(testLinks[0].rho, -0.5, 'should not change the link it is given')
	test.end()
})

tape('retestLinks() leaves out a covariate that is the same in all of the samples', test => {
	// the 20 samples outside the group: the group covariate is 0 in each
	const sampleIdx = values.samples.flatMap((_, i) => (i % 3 == 0 ? [] : [i]))
	const holding = retestLinks(testLinks, values, sampleIdx)
	test.equal(holding.length, 1, 'should still test the links')
	test.true(near(holding[0].rho, -0.898318), `should rank within the samples given: ${holding[0].rho}`)
	test.true(
		near(holding[0].deltaBeta, 0.315833),
		`should take the fifths of the samples given: ${holding[0].deltaBeta}`
	)
	test.throws(() => retestLinks(testLinks, values, [0, 1, 2, 3]), /too few/, 'should throw on too few samples')
	test.end()
})

tape('checkExpressionLinkValues() throws on values that a link cannot be tested with', test => {
	test.equal(checkExpressionLinkValues(values, testLinks), values, 'should return values that have every link')
	test.throws(
		() => checkExpressionLinkValues(values, [link('chr3', 1, 2, 'A')]),
		/regions chr3:1-2 beta does not have 30 values/,
		'should throw on a link whose region has no values'
	)
	test.throws(
		() => checkExpressionLinkValues(values, [link('chr1', 100, 200, 'C')]),
		/expression C does not have 30 values/,
		'should throw on a link whose gene has no values'
	)
	const short = { ...values, covariates: [{ name: 'level', values: [1, 2] }] }
	test.throws(
		() => checkExpressionLinkValues(short, []),
		/covariate level does not have 30 values/,
		'should throw on a short array'
	)
	const text = { ...values, expression: { ...values.expression, A: values.expression.A.map(String) as any } }
	test.throws(
		() => checkExpressionLinkValues(text, testLinks),
		/expression A has a value that is not a number/,
		'should throw on a value that is not a number'
	)
	test.end()
})

tape('higherIn() names the group of a link that carries the difference between two groups', test => {
	const differs = { methQ: 0.001, featureQ: 0.01 }
	test.equal(higherIn({ ...differs, methDiff: -0.1, featureDiff: 0.5 }), 'second', 'should name the second group')
	test.equal(higherIn({ ...differs, methDiff: 0.1, featureDiff: -0.5 }), 'first', 'should name the first group')
	test.equal(
		higherIn({ ...differs, rho: 0.4, methDiff: 0.1, featureDiff: 0.5 }),
		'second',
		'should name the group of a positive link whose two differences are in the same direction'
	)
	test.equal(
		higherIn({ ...differs, rho: 0.4, methDiff: -0.1, featureDiff: 0.5 }),
		undefined,
		'should name no group for a positive link whose two differences are in opposite directions'
	)
	test.equal(
		higherIn({ ...differs, rho: -0.4, methDiff: -0.1, featureDiff: 0.5 }),
		'second',
		'should name the group of a negative link as of a link without a correlation'
	)
	test.equal(
		higherIn({ ...differs, methDiff: 0.1, featureDiff: 0.5 }),
		undefined,
		'should name no group when both differ the same way'
	)
	test.equal(
		higherIn({ methQ: 0.2, featureQ: 0.01, methDiff: -0.1, featureDiff: 0.5 }),
		undefined,
		'should name no group when the methylation does not differ'
	)
	test.equal(
		higherIn({ methQ: 0.001, featureQ: null, methDiff: -0.1, featureDiff: 0.5 }),
		undefined,
		'should name no group without a test of the feature'
	)
	test.end()
})

tape("otherGenes() lists the other genes that a link's region is linked to", test => {
	const link = (gene: string, start: number) => ({ chr: 'chr1', start, stop: start + 500, gene })
	test.deepEqual(
		// the region at 100 is linked to A, to B, and to C twice, as to two of its start sites
		otherGenes([link('A', 100), link('B', 100), link('C', 100), link('C', 100), link('A', 9000)]),
		[['B', 'C'], ['A', 'C'], ['A', 'B'], ['A', 'B'], undefined],
		'should list each other gene once, and nothing for a region with one gene'
	)
	test.end()
})

tape('parseExpressionLinks() reads the columns of a link that a few samples carry', test => {
	const subsetHeader = header + '\tsubset_samples\tmeth_diff\tfeature_diff'
	const row = 'chr2\t100\t200\tFRZB\t-0.2\t0.1\t6.5\t22\t1\t1350'
	const links = parseExpressionLinks([subsetHeader, row + '\t15\t-0.6\t1.1', row + '\t9\t0.4\t-2'].join('\n'))
	test.deepEqual(
		links.map(l => [l.subsetSamples, l.methDiff, l.featureDiff, l.higherIn]),
		[
			[15, -0.6, 1.1, 'second'],
			[9, 0.4, -2, 'first']
		],
		'should read the count and the differences, and name the subset, the second group, when the feature is higher in it'
	)
	test.throws(
		() => parseExpressionLinks([subsetHeader, row + '\t0\t-0.6\t1.1'].join('\n')),
		/line 2: subset_samples is not a count/,
		'should throw on a subset without samples'
	)
	test.throws(
		() => parseExpressionLinks([subsetHeader, row + '\t15\t\t1.1'].join('\n')),
		/line 2: meth_diff is not a number/,
		'should throw on a subset without its methylation difference'
	)
	const named = subsetHeader + '\tsubset_sample_names'
	test.deepEqual(
		parseExpressionLinks([named, row + '\t2\t-0.6\t1.1\tS1,S2'].join('\n'))[0].subsetSampleNames,
		['S1', 'S2'],
		"should read the names of the subset's samples"
	)
	test.throws(
		() => parseExpressionLinks([named, row + '\t3\t-0.6\t1.1\tS1,S2'].join('\n')),
		/line 2: subset_sample_names has 2 names, not subset_samples/,
		'should throw when they are not as many as subset_samples'
	)
	test.end()
})

tape('sampleIdsOf() gives the ids of the samples of a subset, or none', test => {
	const ids = new Map([
		['S1', 5],
		['S2', 9]
	])
	test.deepEqual(
		sampleIdsOf(['S2', 'S1'], n => ids.get(n)),
		[9, 5],
		'should give the id of each name'
	)
	test.equal(
		sampleIdsOf(['S1', 'S3'], n => ids.get(n)),
		undefined,
		'should give none when a name is not one of the dataset, not a smaller subset'
	)
	test.end()
})

tape("parseExpressionLinks() reads where a link's region lies for its gene", test => {
	const links = parseExpressionLinks(
		[
			`${header}\tgene_part`,
			'chr2\t100\t200\tFRZB\t-0.7\t0.5\t0.35\t22\t1\t1350\tpromoter',
			'chr4\t5\t9\tJCHAIN\t0.4\t-0.1\t0.04\t3\t0\t0\t'
		].join('\n')
	)
	test.deepEqual(
		links.map(l => l.genePart),
		['promoter', undefined],
		'should give the gene part as the file has it, and none for an empty field'
	)
	test.equal(links[1].rho, 0.4, 'should take a link with a positive correlation')
	test.end()
})

tape('inDirection() gives the links of one direction', test => {
	const links = [link('chr1', 100, 200, 'A'), { ...link('chr2', 10, 50, 'B'), rho: 0.5 }]
	test.equal(inDirection(links), links, 'should give every link without a direction')
	test.deepEqual(
		inDirection(links, 'negative').map(l => l.gene),
		['A'],
		'should give the links with a correlation below 0'
	)
	test.deepEqual(
		inDirection(links, 'positive').map(l => l.gene),
		['B'],
		'should give the links with a correlation above 0'
	)
	test.throws(() => inDirection(links.slice(0, 1), 'positive'), /no positive links/, 'should throw when none is left')
	test.throws(() => inDirection(links, 'up' as any), /unknown direction/, 'should throw on another direction')
	test.end()
})

tape('partCounts() counts the links at each place of a region for its gene, by direction', test => {
	const link = (genePart: string | undefined, rho: number) => ({ genePart, rho })
	test.deepEqual(
		partCounts([
			link('enhancer', 0.5),
			link('gene body', 0.5),
			link('gene body', -0.5),
			link('promoter', -0.5),
			link(undefined, 0.5)
		]),
		[
			{ part: 'promoter', negative: 1, positive: 0 },
			{ part: 'gene body', negative: 1, positive: 1 },
			{ part: 'enhancer', negative: 0, positive: 1 }
		],
		'should count by place and direction, the known places in their order and another after, without a link that has none'
	)
	test.deepEqual(partCounts([link(undefined, 0.5)]), [], 'should give nothing for links without a place')
	test.end()
})

tape('retestLinks() tests a positive link on its own side', test => {
	// as testLinks, with the third link positive in the file: its rho in these samples is +0.890877
	const links = [testLinks[0], testLinks[1], { ...testLinks[2], rho: 0.5 }]
	const holding = retestLinks(
		links,
		values,
		values.samples.map((_, i) => i)
	)
	test.deepEqual(
		holding.map(l => `${l.chr} ${l.gene}`),
		['chr1 A', 'chr2 B'],
		'should give a positive link whose correlation is positive in the samples'
	)
	test.true(near(holding[1].rho, 0.890877), `should give the correlation with its sign: ${holding[1].rho}`)
	test.true(
		near(holding[1].score, -holding[1].rho * holding[1].deltaBeta) && holding[1].score > 0,
		'should give a score above 0 when the methylation difference goes with the correlation'
	)
	test.deepEqual(
		retestLinks(
			[{ ...testLinks[0], rho: 0.5 }],
			values,
			values.samples.map((_, i) => i)
		),
		[],
		'should not give a positive link whose correlation is negative in the samples'
	)
	test.end()
})

tape("mostDifferentGroup() names the group in which a link's feature differs by the most", test => {
	const diffs = [
		{ group: 'A', diff: 0.1, q: 0.001 },
		{ group: 'B', diff: -0.3, q: 0.01 },
		{ group: 'C', diff: 0.5, q: 0.2 }
	]
	test.deepEqual(
		mostDifferentGroup(diffs),
		{ differsIn: 'B', differsInBy: -0.3 },
		'should give the largest difference, of either sign, among the groups that differ'
	)
	test.equal(mostDifferentGroup([diffs[2]]), undefined, 'should give nothing when no group differs')
	test.equal(mostDifferentGroup(undefined), undefined, 'should give nothing for a link without groups')
	test.end()
})

tape('retestLinks() does not test a region with too many missing values, as the scan', test => {
	const all = values.samples.map((_, i) => i)
	const region = values.regions['chr1:100-200']
	// 7 of 30 missing is over the limit of 20%
	const beta = region.beta.map((b, i) => (i < 7 ? null : b))
	const missing = { ...values, regions: { ...values.regions, 'chr1:100-200': { ...region, beta } } }
	test.deepEqual(retestLinks([testLinks[0]], values, all).length, 1, 'should give the link with one value missing')
	test.deepEqual(retestLinks([testLinks[0]], missing, all), [], 'should not give it with 7 of 30 missing')
	test.end()
})

tape('retestLinks() keeps a perfect correlation', test => {
	// the expression of C is in the reverse order of the methylation of the region: rho is -1, give or take rounding
	const beta = values.regions['chr2:10-50'].beta as number[]
	const perfect = { ...values, expression: { ...values.expression, C: beta.map(b => -b) } }
	const holding = retestLinks(
		[link('chr2', 10, 50, 'C')],
		perfect,
		values.samples.map((_, i) => i)
	)
	test.equal(holding.length, 1, 'should give the link')
	test.true(holding[0].rho < -0.999999 && holding[0].rho > -1, `should give a rho just inside -1: ${holding[0].rho}`)
	test.end()
})

tape('retestLinks() does not test a region whose domain the covariates explain whole, as the scan', test => {
	// the domain ranks as the first covariate does: after the covariates, only rounding is left of it
	const region = values.regions['chr1:100-200']
	const domain = values.covariates[0].values.map(v => v * 2)
	const explained = { ...values, regions: { ...values.regions, 'chr1:100-200': { ...region, domain } } }
	const all = values.samples.map((_, i) => i)
	test.equal(retestLinks([testLinks[0]], values, all).length, 1, 'should give the link with its own domain')
	test.deepEqual(retestLinks([testLinks[0]], explained, all), [], 'should not give it with that domain')
	test.end()
})

tape('retestLinks() gives no link for a methylation and an expression that the domain explains whole', test => {
	// both rank as the domain: beside it only rounding is left, which once gave a link of rho -0.79 here
	let seed = 2
	const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647
	const domain = Array.from({ length: 30 }, random)
	const explained = {
		samples: domain.map((_, i) => `s${i}`),
		covariates: [{ name: 'c', values: domain.map(random) }],
		regions: { 'chr1:1-2': { beta: domain.map(d => d / 2), domain } },
		expression: { G: domain.map(d => -d * 3) }
	}
	test.deepEqual(
		retestLinks(
			[link('chr1', 1, 2, 'G'), { ...link('chr1', 1, 2, 'G'), rho: 0.5 }],
			explained,
			domain.map((_, i) => i)
		),
		[],
		'should give neither a negative nor a positive link'
	)
	test.end()
})
