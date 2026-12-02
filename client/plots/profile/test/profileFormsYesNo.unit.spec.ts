import tape from 'tape'
import { select } from 'd3-selection'
import { getSCTermId, isPOCScoreTerm, getYesNoItems, getSCPercentsByLabel, profileForms } from '../profileForms.js'

/*
Tests for how the profileForms Yes/No tab pairs Point of Care (POC) terms with Site Coordinator
(SC) terms, and how SC answers are keyed for the bar colors.

  • the SC twin of a POC term has the POC id without the POC prefix
  • only multivalue terms are POC score terms, even when a SC term carries the same subtype
  • a POC term with a SC twin, a POC-only term and a SC-only term each become one item, in that order
  • SC answers are keyed by label whether the SC term stores codes or labels
  • the category legend is placed clear of the filter legend
*/

const YN = 'YN Graph'
const poc = (id: string) => ({ term: { id, type: 'multivalue', subtype: YN } })
const sc = (id: string, values: any = {}) => ({ term: { id, type: 'categorical', subtype: YN, values } })

tape('\n', function (test) {
	test.comment('-***- profile/profileFormsYesNo -***-')
	test.end()
})

tape('getSCTermId() drops only a leading POC prefix', function (test) {
	test.equal(getSCTermId('POCFNCNPQ7'), 'FNCNPQ7', 'should drop the POC prefix')
	test.equal(getSCTermId('FDIQ1_MRI'), 'FDIQ1_MRI', 'should leave an id without the prefix unchanged')
	test.equal(getSCTermId('FPOC1'), 'FPOC1', 'should not drop POC in the middle of an id')
	test.end()
})

tape('isPOCScoreTerm() accepts only multivalue terms of the tab subtype', function (test) {
	test.ok(isPOCScoreTerm(poc('POCFNCNPQ7'), YN), 'should accept a multivalue term of the subtype')
	test.notOk(isPOCScoreTerm(sc('FNCNPQ7'), YN), 'should reject a SC term with the same subtype')
	test.notOk(isPOCScoreTerm(poc('POCFX1'), 'Likert Graph'), 'should reject a term of another subtype')
	test.end()
})

tape('getYesNoItems() pairs POC and SC terms and keeps POC-only and SC-only items', function (test) {
	const paired = poc('POCFNCNPQ7')
	const pocOnly = poc('POCFNCNPQ11_INCLUSIVE')
	const twin = sc('FNCNPQ7')
	const scOnly = sc('FDIQ1_MRI')
	const items = getYesNoItems([paired, pocOnly], { FNCNPQ7: twin, FDIQ1_MRI: scOnly }, [scOnly])
	test.deepEqual(
		items,
		[{ tw: paired, scTW: twin }, { tw: pocOnly, scTW: undefined }, { scTW: scOnly }],
		'should return the paired item, the POC-only item, then the SC-only item'
	)
	test.deepEqual(getYesNoItems([], {}, []), [], 'should return no items for a tab without terms')
	test.end()
})

tape('getSCPercentsByLabel() keys SC answers by label', function (test) {
	const values = { '1': { label: 'Yes' }, '0': { label: 'No' }, '-99': { label: 'Do not know' } }
	test.deepEqual(
		getSCPercentsByLabel({ '1': 34, '0': 12, '99': 2 }, sc('FNCNPQ7', values)),
		{ Yes: 34, No: 12, '99': 2 },
		'should map codes to labels and keep a key without a label'
	)
	test.deepEqual(
		getSCPercentsByLabel({ Yes: 47, No: 1 }, sc('FDIQ1_MRI', values)),
		{ Yes: 47, No: 1 },
		'should keep keys that are already labels'
	)
	test.deepEqual(
		getSCPercentsByLabel({ '1': 2, Yes: 3 }, sc('FX', values)),
		{ Yes: 5 },
		'should add up a code and a label for the same category'
	)
	test.end()
})

tape('placeLegend() keeps the category legend clear of the filter legend', function (test) {
	const svg = select(document.body).append('svg').attr('width', 1200).attr('height', 300)
	const legendG = svg.append('g')
	const rect = legendG.append('rect').attr('height', 14)
	/* the filter legend is at x = 200 + 420 + 60 = 680; filterRows sets how far down it reaches:
	its bottom is at 50 + 40 + filterRows * 22 + 20 */
	const place = (legendWidth: number, filterRows: number, x: number, y: number) => {
		rect.attr('width', legendWidth)
		svg.attr('height', 300)
		const ctx = Object.assign(Object.create(profileForms.prototype), {
			dom: { svg, legendG },
			shift: 200,
			shiftTop: 50,
			settings: { svgw: 420 },
			getFilterLegendRowCount: () => filterRows
		})
		ctx.placeLegend(x, y)
		return { transform: legendG.attr('transform'), height: Number(svg.attr('height')) }
	}
	test.equal(place(800, 1, 550, 400).transform, 'translate(550, 400)', 'as given when the filter legend ends above')
	test.equal(
		place(100, 20, 550, 400).transform,
		'translate(550, 400)',
		'as given when it ends left of the filter legend'
	)
	test.equal(place(300, 20, 550, 400).transform, 'translate(360, 400)', 'moved left of a filter legend that reaches it')
	const below = place(800, 20, 550, 400)
	test.equal(below.transform, 'translate(550, 550)', 'below the filter legend when there is no room to its left')
	test.equal(below.height, 550 + 14 + 20, 'the svg is made taller to show the legend')
	test.equal(place(800, 20, 0, 400).transform, 'translate(0, 550)', 'a legend at x=0 is also moved below')
	test.equal(place(100, 1, 0, 200).height, 300, 'the svg height is kept when the legend fits')
	if ((test as any)._ok) svg.remove()
	test.end()
})
