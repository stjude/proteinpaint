import tape from 'tape'
import { allowsCollectionFraction } from '../TermSettingApi.ts'

/*
Tests:
	allowsCollectionFraction() - usecases that take a numeric term collection as a fraction
*/

tape('\n', function (test) {
	test.comment('-***- termsetting/TermSettingApi -***-')
	test.end()
})

tape('allowsCollectionFraction() - usecases that take a numeric term collection as a fraction', test => {
	const allowed = [
		{ target: 'barchart', detail: 'term2' },
		{ target: 'violin', detail: 'term0' },
		{ target: 'regression', detail: 'independent' },
		{ target: 'sampleScatter', detail: 'colorTW' }
	]
	for (const usecase of allowed) test.equal(allowsCollectionFraction(usecase), true, JSON.stringify(usecase))

	const notAllowed = [
		{ target: 'barchart', detail: 'term' },
		{ target: 'regression', detail: 'outcome' },
		// of the scatter pills, only Color offers a fraction
		{ target: 'sampleScatter', detail: 'shapeTW' },
		{ target: 'sampleScatter', detail: 'numeric' },
		{ target: 'sampleScatter', detail: 'term0' },
		{ target: 'default' }
	]
	for (const usecase of notAllowed) test.equal(allowsCollectionFraction(usecase), false, JSON.stringify(usecase))

	test.end()
})
