import tape from 'tape'
import { SearchHandler, filterIsoforms } from '../isoformExpression.ts'
import type { GeneModel } from '#dom/types/isoformSelect'
import { ISOFORM_EXPRESSION } from '#types'
import * as d3s from 'd3-selection'

/** Helper to create a minimal GeneModel for testing */
function mockGm(isoform: string): GeneModel {
	return { isoform, chr: 'chr1', start: 0, stop: 100, exon: [[0, 100]] }
}

/**************
 test sections
***************/

tape('\n', function (test) {
	test.comment('-***- termdb/handlers/isoformExpression -***-')
	test.end()
})

tape('selectIsoform() should call callback with configured unit from termdbConfig', test => {
	const handler = new SearchHandler()
	let selected: any, selectedQ: any

	handler.callback = tw => {
		selected = tw.term
		selectedQ = tw.q
	}
	handler.app = {
		vocabApi: {
			termdbConfig: {
				queries: {
					isoformExpression: { unit: 'TPM' }
				}
			}
		}
	} as any

	handler.selectIsoform('ENST00000269305', 'TP53')
	test.equal(selected?.isoform, 'ENST00000269305', 'Should pass selected isoform')
	test.equal(selected?.gene, 'TP53', 'Should pass gene')
	test.equal(selected?.name, 'ENST00000269305 TPM', 'Should include configured unit in term name')
	test.equal(selected?.type, ISOFORM_EXPRESSION, 'Should set type to isoformExpression')
	test.deepEqual(selectedQ, {}, 'Should give the term in a term wrapper with an empty q')

	test.end()
})

tape('selectIsoform() should use default unit when not configured', test => {
	const handler = new SearchHandler()
	let selected: any

	handler.callback = tw => {
		selected = tw.term
	}
	handler.app = {
		vocabApi: {
			termdbConfig: {
				queries: {}
			}
		}
	} as any

	handler.selectIsoform('ENST00000269305', 'TP53')
	test.equal(selected?.isoform, 'ENST00000269305', 'Should pass selected isoform')
	test.equal(selected?.name, 'ENST00000269305 TPM', 'Should use default unit TPM')
	test.equal(selected?.type, ISOFORM_EXPRESSION, 'Should set type to isoformExpression')

	test.end()
})

tape('selectCollection() should create a custom termCollection from multiple isoforms', test => {
	const handler = new SearchHandler()
	let selected: any

	handler.callback = tw => {
		selected = tw.term
	}
	handler.app = {
		vocabApi: {
			termdbConfig: {
				queries: {
					isoformExpression: { unit: 'TPM' }
				}
			}
		}
	} as any

	handler.selectCollection([mockGm('ENST00000256078'), mockGm('ENST00000311936')], 'KRAS')
	test.equal(selected?.type, 'termCollection', 'Should set type to termCollection')
	test.equal(selected?.isCustom, true, 'Should set isCustom flag')
	test.equal(selected?.memberType, 'numeric', 'Should set memberType to numeric')
	test.equal(selected?.name, 'KRAS Isoforms (TPM)', 'Should include gene and unit in name')
	test.equal(selected?.isleaf, true, 'Should set isleaf')
	test.ok(selected?.propsByTermId.ENST00000256078.color, 'Should assign the first isoform a color')
	test.ok(selected?.propsByTermId.ENST00000311936.color, 'Should assign the second isoform a color')
	test.notEqual(
		selected?.propsByTermId.ENST00000256078.color,
		selected?.propsByTermId.ENST00000311936.color,
		'Should assign distinct member colors'
	)

	// termlst shape
	test.equal(selected?.termlst?.length, 2, 'Should have 2 member terms')
	const mt = selected.termlst[0]
	test.equal(mt.id, 'ENST00000256078', 'Member term id should be the isoform ID')
	test.equal(mt.name, 'ENST00000256078', 'Member term name should be the isoform ID')
	test.equal(mt.type, 'isoformExpression', 'Member term type should be isoformExpression')
	test.equal(mt.isoform, 'ENST00000256078', 'Member term should carry isoform field')

	test.end()
})

tape('selectCollection() should use default unit when not configured', test => {
	const handler = new SearchHandler()
	let selected: any

	handler.callback = tw => {
		selected = tw.term
	}
	handler.app = {
		vocabApi: {
			termdbConfig: {
				queries: {}
			}
		}
	} as any

	handler.selectCollection([mockGm('ENST00000256078'), mockGm('ENST00000311936')], 'KRAS')
	test.equal(selected?.name, 'KRAS Isoforms (TPM)', 'Should use default unit TPM')

	test.end()
})

tape('selectCollection() renders fraction choices when requested', test => {
	const handler = new SearchHandler()
	const holder = d3s.select('body').append('div')
	let selected: any
	handler.callback = term => {
		selected = term
	}
	handler.app = {
		vocabApi: { termdbConfig: { queries: { isoformExpression: { unit: 'TPM' } } } }
	} as any
	handler.termCollectionSelectionMode = 'fraction'
	handler.dom = { errDiv: holder.append('div'), isoformDiv: holder.append('div') } as any

	handler.selectCollection([mockGm('ENST00000256078'), mockGm('ENST00000311936')], 'KRAS')
	test.ok(holder.text().includes('Denominator'), 'renders denominator choices')
	;(holder.select('[data-testid="sjpp-term-collection-fraction-select"]').node() as HTMLButtonElement).click()
	test.equal(selected?.type, 'TermCollectionTWFraction', 'returns a fraction wrapper')
	test.deepEqual(
		selected?.q.denominators,
		['ENST00000256078', 'ENST00000311936'],
		'defaults every isoform as a denominator'
	)
	test.deepEqual(selected?.q.numerators, ['ENST00000256078'], 'defaults only the first isoform as numerator')
	test.equal(selected?.term.termlst.length, 2, 'retains every isoform on the collection term')

	holder.remove()
	test.end()
})

tape('showIsoforms multi-select: single isoform calls selectIsoform, multiple calls selectCollection', test => {
	const handler = new SearchHandler()
	const calls: { method: string; args: any }[] = []

	handler.app = {
		vocabApi: {
			termdbConfig: {
				queries: {
					isoformExpression: { unit: 'TPM' }
				}
			}
		}
	} as any

	// Spy on both methods
	handler.selectIsoform = (isoform: string, gene: string) => {
		calls.push({ method: 'selectIsoform', args: { isoform, gene } })
	}
	handler.selectCollection = (gms: GeneModel[], gene: string) => {
		calls.push({ method: 'selectCollection', args: { gms, gene } })
	}

	// Simulate multi-select callback with 1 isoform
	const onMultiSelect1 = (selected: GeneModel[]) => {
		if (selected.length === 1) handler.selectIsoform(selected[0].isoform, 'TP53')
		else handler.selectCollection(selected, 'TP53')
	}
	onMultiSelect1([mockGm('ENST00000269305')])
	test.equal(calls.length, 1, 'Should have one call')
	test.equal(calls[0].method, 'selectIsoform', 'Single isoform should call selectIsoform')

	// Simulate multi-select callback with 2 isoforms
	const onMultiSelect2 = (selected: GeneModel[]) => {
		if (selected.length === 1) handler.selectIsoform(selected[0].isoform, 'KRAS')
		else handler.selectCollection(selected, 'KRAS')
	}
	onMultiSelect2([mockGm('ENST00000256078'), mockGm('ENST00000311936')])
	test.equal(calls.length, 2, 'Should have two calls total')
	test.equal(calls[1].method, 'selectCollection', 'Multiple isoforms should call selectCollection')
	test.equal(calls[1].args.gms.length, 2, 'Should pass both gene models')

	test.end()
})

tape('filterIsoforms() should return only ENST isoforms present in availableItems', test => {
	const gmlst = [mockGm('ENST00000269305'), mockGm('ENST00000413465'), mockGm('NM_000546'), mockGm('ENST00000359597')]
	const availableItems = ['ENST00000269305', 'ENST00000359597']

	const result = filterIsoforms(gmlst, availableItems)
	test.equal(result.length, 2, 'Should return 2 matching isoforms')
	test.equal(result[0].isoform, 'ENST00000269305', 'First match correct')
	test.equal(result[1].isoform, 'ENST00000359597', 'Second match correct')

	test.end()
})

tape('filterIsoforms() should exclude non-ENST isoforms even if in availableItems', test => {
	const gmlst = [mockGm('NM_000546'), mockGm('NR_176326'), mockGm('ENST00000269305')]
	const availableItems = ['NM_000546', 'ENST00000269305']

	const result = filterIsoforms(gmlst, availableItems)
	test.equal(result.length, 1, 'Should only return ENST isoform')
	test.equal(result[0].isoform, 'ENST00000269305', 'Should be the ENST match')

	test.end()
})

tape('filterIsoforms() should return all ENST isoforms when availableItems is empty', test => {
	const gmlst = [mockGm('ENST00000269305'), mockGm('ENST00000413465'), mockGm('NM_000546')]

	const result = filterIsoforms(gmlst, [])
	test.equal(result.length, 2, 'Should return all ENST isoforms when no filter')
	test.equal(result[0].isoform, 'ENST00000269305', 'First ENST correct')
	test.equal(result[1].isoform, 'ENST00000413465', 'Second ENST correct')

	test.end()
})

tape('filterIsoforms() should return empty array when no ENST isoforms match', test => {
	const gmlst = [mockGm('ENST00000269305'), mockGm('ENST00000413465')]
	const availableItems = ['ENST00000999999']

	const result = filterIsoforms(gmlst, availableItems)
	test.equal(result.length, 0, 'Should return empty when no matches')

	test.end()
})
