import tape from 'tape'
import {
	LigandReceptorBase,
	getDefaultLRFeatureType,
	getLRConfig,
	getLRFeatureLabel,
	getLRGroupLabel,
	getLigandReceptorTermName
} from '../ligandReceptor.ts'
import { routedTermTypes, TwRouter } from '../TwRouter.ts'
import { LIGAND_RECEPTOR } from '#types'

/*
Tests:
	validate() should throw on invalid terms
	fill() should fill in a missing id and name
	getLigandReceptorTermName() should name the pair of groups and the value
	getLRConfig(), getDefaultLRFeatureType(), getLRGroupLabel() and getLRFeatureLabel() should read the dataset config
	constructor should set the term fields
	TwRouter should formulate a ligandReceptor term as a numeric tw
*/

/*************************
 reusable helper functions
**************************/

function getValidRawTerm(opts: any = {}) {
	return Object.assign(
		{},
		{ type: LIGAND_RECEPTOR, source: 'CD4', target: 'M', featureType: 'pathway', feature: 'MIF' },
		opts
	)
}

/** the part of termdbConfig that names the cell groups and the value */
const vocabApi = {
	termdbConfig: {
		queries: {
			singleCell: {
				LR: {
					valueLabel: 'Communication probability',
					groups: [{ name: 'CD4', label: 'CD4 T cells' }, { name: 'M', label: 'Monocytes' }, { name: 'B' }]
				}
			}
		}
	}
} as any

/**************
 test sections
***************/

tape('\n', function (test) {
	test.comment('-***- tw/ligandReceptor.unit -***-')
	test.end()
})

tape('validate() should throw on invalid terms', test => {
	test.throws(() => LigandReceptorBase.validate(null as any), /term is not an object/, 'Should reject a missing term.')
	test.throws(
		() => LigandReceptorBase.validate({ type: 'categorical' } as any),
		/incorrect term.type='categorical'/,
		'Should reject another term type.'
	)
	for (const k of ['source', 'target', 'feature']) {
		test.throws(
			() => LigandReceptorBase.validate(getValidRawTerm({ [k]: undefined })),
			new RegExp(`term.${k} is missing or not a string`),
			`Should reject a missing ${k}.`
		)
		test.throws(
			() => LigandReceptorBase.validate(getValidRawTerm({ [k]: 1 })),
			new RegExp(`term.${k} is missing or not a string`),
			`Should reject a ${k} that is not a string.`
		)
	}
	test.throws(
		() => LigandReceptorBase.validate(getValidRawTerm({ featureType: undefined })),
		/term.featureType is missing or invalid/,
		'Should reject a missing feature type.'
	)
	test.throws(
		() => LigandReceptorBase.validate(getValidRawTerm({ featureType: 'gene' })),
		/term.featureType is missing or invalid/,
		'Should reject an unknown feature type.'
	)
	test.throws(
		() => LigandReceptorBase.validate(getValidRawTerm({ featureType: 'aggregate', feature: 'MIF' })),
		/term.feature must be 'count' or 'weight'/,
		'Should reject an aggregate feature other than count and weight.'
	)
	for (const term of [
		getValidRawTerm(),
		getValidRawTerm({ featureType: 'interaction', feature: 'MIF_CD74_CD44' }),
		getValidRawTerm({ featureType: 'aggregate', feature: 'count' }),
		getValidRawTerm({ featureType: 'aggregate', feature: 'weight' })
	]) {
		test.doesNotThrow(() => LigandReceptorBase.validate(term), `Should accept a ${term.featureType} term.`)
	}
	test.end()
})

tape('fill() should fill in a missing id and name', test => {
	const term = getValidRawTerm()
	const out = LigandReceptorBase.fill(term, { vocabApi })
	test.equal(out, term, 'Should return the same term reference.')
	test.equal(term.id, 'pathway|CD4|M|MIF', 'Should make the id from the feature type, the groups and the feature.')
	test.equal(term.name, 'CD4 T cells → Monocytes, MIF pathway', 'Should make the name with the labels of the groups.')

	const named = getValidRawTerm({ id: 'my id', name: 'my name' })
	LigandReceptorBase.fill(named, { vocabApi })
	test.deepEqual([named.id, named.name], ['my id', 'my name'], 'Should keep a given id and name.')

	const noConfig = getValidRawTerm()
	LigandReceptorBase.fill(noConfig)
	test.equal(noConfig.name, 'CD4 → M, MIF pathway', 'Should name the groups by their names without the dataset config.')

	const instance = new LigandReceptorBase(getValidRawTerm() as any)
	test.equal(LigandReceptorBase.fill(instance as any), undefined, 'Should do nothing for a class instance.')
	test.throws(
		() => LigandReceptorBase.fill(getValidRawTerm({ source: '' })),
		/term.source is missing/,
		'Should reject an invalid term.'
	)
	test.end()
})

tape('getLigandReceptorTermName() should name the pair of groups and the value', test => {
	const LR = vocabApi.termdbConfig.queries.singleCell.LR
	const name = (opts: any) => getLigandReceptorTermName(getValidRawTerm(opts), LR)
	test.equal(
		name({ featureType: 'interaction', feature: 'MIF_CD74_CD44' }),
		'CD4 T cells → Monocytes, MIF_CD74_CD44',
		'Should name an interaction by its id.'
	)
	test.equal(
		getLigandReceptorTermName(
			getValidRawTerm({ featureType: 'interaction', feature: 'MIF_CD74_CD44' }),
			LR,
			'MIF - (CD74+CD44)'
		),
		'CD4 T cells → Monocytes, MIF - (CD74+CD44)',
		'Should name an interaction by its label where it is given.'
	)
	test.equal(
		getLigandReceptorTermName(getValidRawTerm(), LR, 'MIF - (CD74+CD44)'),
		'CD4 T cells → Monocytes, MIF pathway',
		'Should not use the label of an interaction for another feature type.'
	)
	test.equal(
		name({ featureType: 'aggregate', feature: 'count' }),
		'CD4 T cells → Monocytes, number of interactions',
		'Should name the count.'
	)
	test.equal(
		name({ featureType: 'aggregate', feature: 'weight' }),
		'CD4 T cells → Monocytes, summed communication probability',
		'Should name the weight with the label of the value.'
	)
	test.equal(
		name({ source: 'B', target: 'Nk' }),
		'B → Nk, MIF pathway',
		'Should use the name of a group that has no label or is not in the config.'
	)
	test.end()
})

tape(
	'getLRConfig(), getDefaultLRFeatureType(), getLRGroupLabel() and getLRFeatureLabel() should read the dataset config',
	test => {
		const LR = vocabApi.termdbConfig.queries.singleCell.LR
		test.equal(getLRConfig(vocabApi.termdbConfig), LR, 'Should give the ligand-receptor config of the dataset.')
		test.deepEqual(getLRConfig({ queries: {} }), {}, 'Should give an empty config for a dataset without the data.')
		test.deepEqual(getLRConfig(undefined), {}, 'Should give an empty config without a dataset config.')

		const config = (featureTypes?: string[]) => ({ queries: { singleCell: { LR: { featureTypes } } } })
		test.equal(
			getDefaultLRFeatureType(config(['interaction', 'pathway', 'aggregate'])),
			'pathway',
			'Should start on pathways where the dataset has them.'
		)
		test.equal(
			getDefaultLRFeatureType(config(['aggregate', 'interaction'])),
			'interaction',
			'Should start on interactions without pathways.'
		)
		test.equal(getDefaultLRFeatureType(config(['aggregate'])), 'aggregate', 'Should start on the only feature type.')
		test.equal(getDefaultLRFeatureType(config([])), undefined, 'Should give no feature type without a matrix.')
		test.equal(getDefaultLRFeatureType({}), undefined, 'Should give no feature type without the data.')

		const label = getLRGroupLabel(LR)
		test.deepEqual(
			[label('CD4'), label('B'), label('Nk')],
			['CD4 T cells', 'B', 'Nk'],
			'Should label a group by its label, or its name when it has none or is not in the config.'
		)
		test.equal(getLRGroupLabel()('CD4'), 'CD4', 'Should label a group by its name without a config.')

		test.equal(getLRFeatureLabel({ feature: 'count' }, LR), 'Number of interactions', 'Should label the count.')
		test.equal(
			getLRFeatureLabel({ feature: 'weight' }, LR),
			'Summed communication probability',
			'Should label the weight with the label of the value.'
		)
		test.equal(getLRFeatureLabel({ feature: 'weight' }), 'Summed value', 'Should label the weight without a config.')
		test.equal(
			getLRFeatureLabel({ feature: 'MIF_CD74_CD44', name: 'MIF - (CD74+CD44)' }, LR),
			'MIF - (CD74+CD44)',
			'Should label an interaction by its name.'
		)
		test.equal(getLRFeatureLabel({ feature: 'MIF' }, LR), 'MIF', 'Should label a feature without a name by its id.')
		test.end()
	}
)

tape('constructor should set the term fields', test => {
	const x = new LigandReceptorBase(getValidRawTerm() as any)
	test.deepEqual(
		[x.type, x.source, x.target, x.featureType, x.feature],
		[LIGAND_RECEPTOR, 'CD4', 'M', 'pathway', 'MIF'],
		'Should set the type, the groups and the feature.'
	)
	test.throws(
		() => new LigandReceptorBase(getValidRawTerm({ featureType: 'gene' }) as any),
		/term.featureType is missing or invalid/,
		'Should reject an invalid term.'
	)
	test.end()
})

tape('TwRouter should formulate a ligandReceptor term as a numeric tw', async test => {
	test.ok(routedTermTypes.has(LIGAND_RECEPTOR), 'ligandReceptor is a routed term type')
	const tw = await TwRouter.fill({ term: getValidRawTerm(), q: {} } as any, { vocabApi })
	test.equal(tw.type, 'NumTWCont', 'Should be continuous by default.')
	test.equal(tw.term.name, 'CD4 T cells → Monocytes, MIF pathway', 'Should fill in the name of the term.')
	test.end()
})
