import tape from 'tape'
import { getViewModeId, getAxisRanges, mayApplyViewModeChoices, makeOccurrenceMode } from '../viewMode'

/*
test sections:

getViewModeId()
getAxisRanges()
mayApplyViewModeChoices() - mode
mayApplyViewModeChoices() - axis ranges
*/

tape('\n', test => {
	test.comment('-***- mds3/viewMode unit -***-')
	test.end()
})

tape('getViewModeId()', test => {
	const getId = mode => getViewModeId({ skewer: { viewModes: [{ type: 'skewer' }, { ...mode, inuse: true }] } })
	test.equal(getId({ type: 'skewer' }), 'skewer', 'lollipops')
	test.equal(getId(makeOccurrenceMode()), 'numeric.byAttribute.occurrence', 'numeric mode by attribute')
	test.equal(getId({ type: 'numeric', byInfo: 'AF' }), 'numeric.byInfo.AF', 'numeric mode by info field')
	test.equal(getViewModeId({}), undefined, 'undefined for a track without view modes')
	test.equal(getViewModeId({ viewMode: 'skewer' }), 'skewer', 'the mode to use, for a track that is not initiated')
	test.end()
})

tape('getAxisRanges()', test => {
	const viewModes = [
		{ type: 'skewer', inuse: true },
		{ type: 'numeric', byInfo: 'AF', axisSetting: { auto: 1 } },
		{ ...makeOccurrenceMode(), axisSetting: { fixed: { min: 0, max: 5 } } }
	]
	const range = { viewMode: 'numeric.byAttribute.occurrence', min: 0, max: 5 }
	test.deepEqual(getAxisRanges({ skewer: { viewModes } }), [range], 'has fixed ranges, also of a mode not in use')
	test.equal(getAxisRanges({}), undefined, 'undefined for a track without view modes')
	test.deepEqual(getAxisRanges({ axisRanges: [range] }), [range], 'those to use, for a track that is not initiated')
	test.end()
})

tape('mayApplyViewModeChoices() - mode', test => {
	// returns id of the mode in use, and the number of modes
	const use = (viewMode?: string) => {
		const viewModes = [{ type: 'numeric', byInfo: 'AF', inuse: true }, { type: 'skewer' }]
		const tk = { viewMode, skewer: { viewModes } }
		mayApplyViewModeChoices(tk)
		test.equal(viewModes.filter((n: any) => n.inuse).length, 1, 'one mode is in use')
		return [getViewModeId(tk), viewModes.length]
	}
	test.deepEqual(use(), ['numeric.byInfo.AF', 2], 'keeps the default when no mode is given')
	test.deepEqual(use('skewer'), ['skewer', 2], 'uses the given mode in place of the default')
	test.deepEqual(use('numeric.byInfo.AF'), ['numeric.byInfo.AF', 2], 'uses the given mode that is the default')
	test.deepEqual(use('numeric.byInfo.other'), ['numeric.byInfo.AF', 2], 'ignores a mode that the track does not have')
	const occurrence = 'numeric.byAttribute.occurrence'
	test.deepEqual(use(occurrence), [occurrence, 3], 'adds the occurrence mode, before there is data')
	test.end()
})

tape('mayApplyViewModeChoices() - axis ranges', test => {
	const axisRanges = [
		{ viewMode: 'numeric.byInfo.AF', min: 0, max: 1 },
		{ viewMode: 'numeric.byAttribute.occurrence', min: 0, max: 5 },
		{ viewMode: 'numeric.byInfo.other', min: 2, max: 3 }
	]
	const tk = {
		axisRanges,
		skewer: {
			viewModes: [
				{ type: 'skewer', inuse: true },
				{ type: 'numeric', byInfo: 'AF' }
			]
		}
	}
	mayApplyViewModeChoices(tk)
	test.deepEqual(
		getAxisRanges(tk),
		axisRanges.slice(0, 2),
		'sets ranges, and ignores that of a mode the track does not have'
	)
	test.equal(getViewModeId(tk), 'skewer', 'the mode in use is unchanged')
	test.end()
})
