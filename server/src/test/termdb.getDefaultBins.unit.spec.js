import tape from 'tape'
import { trigger_getDefaultBins } from '../termdb.getDefaultBins.js'

tape('getDefaultBins routes pseudobulk through the nested single-cell query handler', async test => {
	let receivedArgs
	const ds = {
		queries: {
			singleCell: {
				pseudobulk: {
					async get(args) {
						receivedArgs = args
						return { term2sample2value: new Map([['pseudobulk-tw', { sample1: 1, sample2: 3 }]]) }
					}
				}
			}
		}
	}
	const q = {
		genome: 'hg38',
		dslabel: 'test',
		tw: {
			$id: 'pseudobulk-tw',
			term: {
				type: 'pseudobulk',
				name: 'geneExpression Blast TP53',
				assay: 'geneExpression',
				memberId: 'Cell Type',
				category: 'Blast',
				gene: 'TP53'
			},
			q: { mode: 'discrete', type: 'regular-bin' }
		}
	}
	let response

	await trigger_getDefaultBins(q, ds, {
		send(value) {
			response = value
		}
	})

	test.ok(receivedArgs, 'calls the pseudobulk query handler')
	test.equal(receivedArgs.terms[0], q.tw, 'passes the pseudobulk term wrapper')
	test.equal(response.min, 1, 'returns the minimum pseudobulk value')
	test.equal(response.max, 3, 'returns the maximum pseudobulk value')
	test.equal(response.error, undefined, 'does not return a routing error')
	test.end()
})

tape('getDefaultBins routes ligandReceptor through the nested single-cell query handler', async test => {
	let receivedArgs
	const get = async args => {
		receivedArgs = args
		return { term2sample2value: new Map([['lr-tw', { sample1: 0, sample2: 4 }]]) }
	}
	const q = {
		tw: {
			$id: 'lr-tw',
			term: { type: 'ligandReceptor', source: 'B', target: 'M', featureType: 'aggregate', feature: 'count' },
			q: { mode: 'discrete', type: 'regular-bin' }
		}
	}
	let response
	await trigger_getDefaultBins(q, { queries: { singleCell: { LR: { get } } } }, { send: v => (response = v) })
	test.equal(receivedArgs.terms[0], q.tw, 'passes the term wrapper to the getter of the ligand-receptor query')
	test.deepEqual([response.min, response.max], [0, 4], 'returns the range of the values')

	// a dataset whose ligand-receptor query has no matrix has no getter
	await trigger_getDefaultBins(q, { queries: { singleCell: { LR: {} } } }, { send: v => (response = v) })
	test.equal(
		response.error,
		'term type ligandReceptor not supported by this dataset',
		'returns an error when the query has no getter'
	)
	test.end()
})

tape('getDefaultBins rejects a reserved tw.$id before touching the single-cell bins cache', async test => {
	const ds = {
		queries: {
			singleCell: {
				geneExpression: {
					sample2gene2expressionBins: new Map(),
					async get() {
						test.fail('should not query gene expression data for a rejected $id')
						return {}
					}
				}
			}
		}
	}
	const q = {
		tw: { $id: '__proto__', term: { type: 'singleCellGeneExpression', sample: 's1', gene: 'TP53' } }
	}
	let response
	await trigger_getDefaultBins(q, ds, { send: value => (response = value) })

	test.ok(response.error, 'returns an error instead of caching through $id')
	test.notOk({}.bins, 'does not pollute Object.prototype')
	test.end()
})

tape(
	'getDefaultBins stores a __proto__-named tw.term.sample as an ordinary Map key, not a prototype reassignment',
	async test => {
		const sample2gene2expressionBins = new Map()
		const ds = {
			queries: {
				singleCell: {
					geneExpression: {
						sample2gene2expressionBins,
						async get() {
							return { c1: 1, c2: 2 }
						}
					}
				}
			}
		}
		const q = {
			tw: { $id: 'someGeneId', term: { type: 'singleCellGeneExpression', sample: '__proto__', gene: 'TP53' } }
		}
		let response
		await trigger_getDefaultBins(q, ds, { send: value => (response = value) })

		test.equal(response.error, undefined, 'processes normally, no special-casing needed for a Map key')
		test.notOk({}.someGeneId, 'does not pollute Object.prototype')
		test.ok(
			sample2gene2expressionBins.has('__proto__'),
			'stores the cache entry under an ordinary Map key, same as any other sample name'
		)
		test.equal(
			sample2gene2expressionBins.get('__proto__').get('someGeneId').min,
			1,
			'the cached bin config is retrievable from the nested Map'
		)
		test.end()
	}
)

// tw.term.sample for a singleCellGeneExpression term is often a {sID, eID?} object, deserialized
// fresh from JSON on every request -- a new object identity each time even for the same logical
// sample. A Map compares object keys by identity, so caching on the raw object would never hit
// across requests and would grow the cache unboundedly. The cache key must be normalized to the
// stable sID instead.
tape(
	'getDefaultBins caches by the stable sID, not by object identity, for an object-shaped tw.term.sample',
	async test => {
		let getCalls = 0
		const sample2gene2expressionBins = new Map()
		const ds = {
			queries: {
				singleCell: {
					geneExpression: {
						sample2gene2expressionBins,
						async get() {
							getCalls++
							return { c1: 1, c2: 2 }
						}
					}
				}
			}
		}
		// two separate requests: JSON.parse produces a new object each time, but with the same sID
		const makeReq = () => ({
			tw: {
				$id: 'geneA',
				term: { type: 'singleCellGeneExpression', sample: JSON.parse('{"sID":"sample1"}'), gene: 'TP53' }
			}
		})
		let response1, response2
		await trigger_getDefaultBins(makeReq(), ds, { send: v => (response1 = v) })
		await trigger_getDefaultBins(makeReq(), ds, { send: v => (response2 = v) })

		test.equal(getCalls, 1, 'the second request hits the cache instead of re-querying expression data')
		test.equal(
			sample2gene2expressionBins.size,
			1,
			'the outer cache does not grow on repeated requests for the same sample'
		)
		test.deepEqual(response1, response2, 'both requests get the same cached result')
		test.end()
	}
)

// When eID is present, the native getter reads expression data from a file named by eID, not sID
// (see validSampleId() in samplesRoute.ts: sample?.eID || sample?.sID). Two samples that share an
// sID but differ in eID are therefore different underlying data and must not collide in the cache.
tape('getDefaultBins does not conflate two experiments that share an sID but differ in eID', async test => {
	const requestedSamples = []
	const sample2gene2expressionBins = new Map()
	const ds = {
		queries: {
			singleCell: {
				geneExpression: {
					sample2gene2expressionBins,
					async get(q, sample) {
						requestedSamples.push(sample)
						// simulate two genuinely different data files for the two experiments
						return sample.eID === 'exp1' ? { c1: 1, c2: 2 } : { c1: 10, c2: 20 }
					}
				}
			}
		}
	}
	const makeReq = eID => ({
		tw: {
			$id: 'geneA',
			term: { type: 'singleCellGeneExpression', sample: { sID: 'sampleX', eID }, gene: 'TP53' }
		}
	})
	let response1, response2
	await trigger_getDefaultBins(makeReq('exp1'), ds, { send: v => (response1 = v) })
	await trigger_getDefaultBins(makeReq('exp2'), ds, { send: v => (response2 = v) })

	test.equal(requestedSamples.length, 2, 'both experiments are queried, not served from a shared cache entry')
	test.equal(sample2gene2expressionBins.size, 2, 'each experiment gets its own cache bucket, keyed by eID')
	test.notDeepEqual(response1, response2, 'the two experiments get their own, distinct bins')
	test.end()
})

tape(
	'getDefaultBins computes the bins of a cached term from the values mapped to the queried sample types',
	async test => {
		// case 10 > visit 11 > specimens 12 and 13 > samples 14 and 15 (of 12), and 16 (of 13)
		const ds = {
			cohort: {
				termdb: {
					hasSampleAncestry: true,
					sampleTypes: {
						1: { parent_id: null },
						2: { parent_id: 1 },
						3: { parent_id: 2 },
						5: { parent_id: 3 }
					},
					// a term of the samples, with cached values
					term2SampleType: new Map([['fraction', 5]]),
					sampleAncestry: [
						{ sample_id: 14, ancestor_id: 12, distance: 1 },
						{ sample_id: 15, ancestor_id: 12, distance: 1 },
						{ sample_id: 16, ancestor_id: 13, distance: 1 },
						{ sample_id: 14, ancestor_id: 10, distance: 3 },
						{ sample_id: 15, ancestor_id: 10, distance: 3 },
						{ sample_id: 16, ancestor_id: 10, distance: 3 }
					]
				}
			},
			sampleId2Type: new Map([
				[10, 1],
				[11, 2],
				[12, 3],
				[13, 3],
				[14, 5],
				[15, 5],
				[16, 5]
			]),
			termid2sample2value: new Map([
				[
					'fraction',
					new Map([
						[14, 0.2],
						[15, 0.5],
						[16, 0.4]
					])
				]
			])
		}
		const getBins = async q => {
			let response
			const tw = {
				$id: 'fraction',
				term: { id: 'fraction', type: 'float' },
				q: { mode: 'discrete', type: 'regular-bin' }
			}
			await trigger_getDefaultBins({ genome: 'hg38', dslabel: 'test', tw, ...q }, ds, {
				send(value) {
					response = value
				}
			})
			return response
		}
		// specimen 12 gets the value of sample 14, the lowest id under it, and specimen 13 that of sample 16
		const specimenBins = await getBins({ sampleMapping: 'toSampleTypes', sampleTypes: [3] })
		test.equal(specimenBins.error, undefined, 'computes bins of the values mapped to the specimens')
		test.deepEqual([specimenBins.min, specimenBins.max], [0.2, 0.4], 'the range is that of the mapped values')
		const caseBins = await getBins({ sampleMapping: 'childrenToParent' })
		test.deepEqual([caseBins.min, caseBins.max], [0.2, 0.2], 'the range is that of the value mapped to the case')
		const sampleBins = await getBins({ sampleTypes: [5] })
		test.deepEqual([sampleBins.min, sampleBins.max], [0.2, 0.5], 'the range is that of all values without mapping')
		test.end()
	}
)
