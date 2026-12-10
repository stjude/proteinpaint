import tape from 'tape'
import { TwRouter } from '../TwRouter.ts'
import type { RawQualTW, RawTW, GroupEntry, TermGroupSetting } from '#types'
import { vocabInit } from '#termdb/vocabulary'
import { termjson } from '../../test/testdata/termjson'
import { QualValues, QualPredefinedGS, QualCustomGS } from '../qualitative.ts'

const vocabApi = vocabInit({ state: { vocab: { genome: 'hg38-test', dslabel: 'TermdbTest' } } })

/*************************
 reusable helper functions
**************************/

function getCustomSet() {
	const groups: GroupEntry[] = [
		{
			name: 'AAA',
			type: 'values',
			values: [
				{
					key: 'ALL',
					label: 'Acute Lymphoblastic Leukemia'
				},
				{
					key: 'AML',
					label: 'AML'
				}
			]
		},
		{
			name: 'BBB',
			type: 'values',
			values: [
				{
					key: `Hodgkin's Lymphoma`,
					label: `Hodgkin's Lymphoma`
				},
				{
					key: `Non-hodgkin's Lymphoma`,
					label: `Non-hodgkin's Lymphoma`
				}
			]
		}
	]
	return { groups }
}

function getTermWithGS() {
	const term = structuredClone(termjson.diaggrp)
	term.groupsetting = {
		disabled: false,
		lst: [
			{
				name: 'AAA vs BBB',
				groups: getCustomSet().groups
			}
		]
	} satisfies TermGroupSetting
	return term
}

/**************
 test sections
***************/

tape('\n', function (test) {
	test.comment('-***- tw/TwRouter.unit -***-')
	test.end()
})

tape('fill({id, q}) nested q.groupsetting (legacy support)', async test => {
	const term = getTermWithGS()
	const tw: RawTW = {
		term,
		q: {
			type: 'predefined-groupset',
			predefined_groupset_idx: 0
		}
	}

	try {
		const fullTw = await TwRouter.fill(tw, { vocabApi })
		test.deepEqual(
			fullTw.q,
			{
				type: 'predefined-groupset',
				predefined_groupset_idx: 0,
				isAtomic: true,
				hiddenValues: {},
				mode: 'discrete'
			},
			`should reshape a legacy nested q.groupsetting`
		)
	} catch (e: any) {
		test.fail(e)
	}

	test.end()
})

tape('initRaw() categorical', async test => {
	{
		const term = getTermWithGS()
		const tw: RawQualTW = {
			$id: 'test.$id',
			term,
			isAtomic: true as const,
			q: {}
		}

		const xtw = await TwRouter.initRaw(tw, { vocabApi })
		test.true(xtw instanceof QualValues, `should return a matching categorical xtw on init() with missing q or q.type`)
	}
	{
		const term = getTermWithGS()
		const tw: RawQualTW = {
			$id: 'test.$id',
			term,
			isAtomic: true as const,
			q: { type: 'predefined-groupset', isAtomic: true as const, predefined_groupset_idx: 0 }
		}

		const xtw = await TwRouter.initRaw(tw, { vocabApi })
		test.true(
			xtw instanceof QualPredefinedGS,
			`should return a matching categorical xtw on init() with q.type='predefined-groupset'`
		)
		test.deepEqual(
			Object.keys(xtw).sort(),
			['$id', 'isAtomic', 'q', 'term', 'type'],
			`should have the expected enumerable keys`
		)
	}

	{
		const term = getTermWithGS()
		const tw: RawQualTW = {
			$id: 'test.$id',
			term,
			isAtomic: true as const,
			q: {
				type: 'custom-groupset',
				isAtomic: true as const,
				customset: getCustomSet(),
				mode: 'discrete'
			}
		}

		const xtw = await TwRouter.initRaw(tw, { vocabApi })
		test.true(
			xtw instanceof QualCustomGS,
			`should return a matching categorical xtw on init() with q.type='custom-groupset'`
		)
		test.deepEqual(
			Object.keys(xtw).sort(),
			['$id', 'isAtomic', 'q', 'term', 'type'],
			`should have the expected enumerable keys`
		)
	}

	test.end()
})

tape('mayFillSampleTypes()', test => {
	const sampleTypes = {
		1: { name: 'Patient', plural_name: 'Patients' },
		2: { name: 'Diagnosis', plural_name: 'Diagnoses', parent_id: 1 },
		3: { name: 'Relapse', plural_name: 'Relapses', parent_id: 1 }
	}
	const termdbConfig = { hasSampleAncestry: true, sampleTypes, queries: { geneExpression: { sampleTypes: [2, 3] } } }
	function getTw(term = {}): any {
		return { term: { gene: 'TP53', type: 'geneExpression', ...term }, q: {} }
	}

	{
		const tw = getTw()
		TwRouter.mayFillSampleTypes(tw, termdbConfig)
		test.deepEqual(tw.term.sampleTypes, [2, 3], 'should fill in the sample types of the query')
		test.equal(tw.term.sampleTypeLabel, '', 'should use an empty label for every sample type of the query')
	}
	{
		const tw = getTw({ sampleTypes: [3] })
		TwRouter.mayFillSampleTypes(tw, termdbConfig)
		test.deepEqual(tw.term.sampleTypes, [3], 'should keep the sample types that a term states')
		test.equal(tw.term.sampleTypeLabel, 'Relapses', 'should name a subset of the sample types of the query')
	}
	{
		const tw = getTw({ sampleTypes: [3], sampleTypeLabel: 'Diagnoses' })
		TwRouter.mayFillSampleTypes(tw, termdbConfig)
		test.equal(tw.term.sampleTypeLabel, 'Relapses', 'should overwrite a label that does not name the sample types')
	}
	{
		const term = { id: 'diaggrp', type: 'categorical' }
		const tw: any = { term: { ...term }, q: {} }
		TwRouter.mayFillSampleTypes(tw, termdbConfig)
		test.deepEqual(tw.term, term, 'should not change a term whose type has no query with sample types')
		tw.term.sampleTypeLabel = 'Relapses'
		TwRouter.mayFillSampleTypes(tw, termdbConfig)
		test.deepEqual(tw.term, term, 'should delete the label of a term without sample types')
	}
	{
		const term = { name: 'TP53', type: 'geneVariant', sampleTypes: [3], sampleTypeLabel: 'Diagnoses' }
		const tw = { term: { ...term }, q: {} }
		TwRouter.mayFillSampleTypes(tw, termdbConfig)
		test.deepEqual(tw.term, term, 'should not change a geneVariant term, which GvBase.fill() fills')
	}
	{
		const tw = { term: { id: 'diaggrp', type: 'categorical', sampleTypes: [3] }, q: {} }
		test.throws(
			() => TwRouter.mayFillSampleTypes(tw, termdbConfig),
			/querySampleTypes is missing/,
			'should throw for sample types of a term whose data have no sample types'
		)
	}
	{
		const tw = getTw()
		const term = { ...tw.term }
		TwRouter.mayFillSampleTypes(tw, { ...termdbConfig, hasSampleAncestry: false })
		test.deepEqual(tw.term, term, 'should not change a term of a dataset without sample ancestry')
		TwRouter.mayFillSampleTypes(tw)
		test.deepEqual(tw.term, term, 'should not change a term without a termdbConfig')
	}

	test.end()
})
