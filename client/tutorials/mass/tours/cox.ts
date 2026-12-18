import type { TutorialEntry } from '#types'

/** Runs a Cox regression by guiding the user through the Charts tab, the outcome and the independent variables, and
 * the Run analysis button. For a dataset whose only regression method is Cox, so that its chart button is named
 * Cox Regression (a dataset with several methods names the button Regression Analysis, and opens a menu) */
export const coxTour: TutorialEntry = {
	id: 'cox',
	title: 'Run a Cox regression',
	subtitle: 'See how variables affect time to an event',
	steps: [
		{
			id: 'intro',
			type: 'info',
			title: 'Cox regression',
			text: 'A Cox regression tests how variables, such as age or sex, are associated with the time until an event, such as relapse. This tour takes five steps: open the Charts tab, open Cox Regression, pick the outcome, add variables, and run the analysis.'
		},
		{
			id: 'charts-tab',
			type: 'highlight',
			// the tab is a cell in each of three rows of a table
			target: ['sjpp-nav-tab-col-CHARTS', 'sjpp-nav-tab-charts-mid', 'sjpp-nav-tab-charts-btm'],
			title: '1. Charts',
			text: 'Charts are launched from the <b>Charts</b> tab. Click it.',
			advanceOn: 'click'
		},
		{
			id: 'cox-regression',
			type: 'highlight',
			// the button is named by the dataset
			target: 'chart-btn:regression',
			title: '2. Cox Regression',
			text: 'Click the <b>Cox Regression</b> button to open its inputs.',
			advanceOn: 'click'
		},
		{ id: 'wait-for-inputs', type: 'waitFor', target: 'outcome', timeoutMs: 15000 },
		{
			id: 'pick-outcome',
			type: 'highlight',
			target: 'outcome',
			title: '3. Pick the outcome',
			text: 'The outcome is the event and the time until it happens. Click the <b>+</b> and pick a survival variable. The next step opens when you have.',
			// the menu of variables opens under the + of the section, so the popover is above it
			side: 'top',
			// the variables are shown once the outcome is set
			advanceOn: { visible: 'independent' }
		},
		{
			id: 'pick-independent',
			type: 'highlight',
			target: 'independent',
			title: '4. Add variables',
			text: 'Independent variables are the ones to test against the outcome. Click the <b>+</b> and pick one, such as age or sex. You can add more later. The next step opens when you have added one.',
			side: 'top',
			advanceOn: { visible: 'sjpp-regression-run' }
		},
		{
			id: 'run',
			type: 'highlight',
			target: 'sjpp-regression-run',
			title: '5. Run the analysis',
			text: 'Click <b>Run analysis</b>. To test more variables first, use the <b>+</b> above to add them.',
			advanceOn: 'click'
		},
		// the analysis runs on the server
		{ id: 'wait-for-results', type: 'waitFor', target: 'sjpp-regression-resultCoefficientTable', timeoutMs: 60000 },
		{
			id: 'results',
			type: 'highlight',
			target: 'sjpp-regression-resultCoefficientTable',
			title: 'The results',
			text: 'Each row is a variable. A hazard ratio above 1 means that the event happens sooner for a higher value, or for that category compared to the reference. Below 1 means later. The p-value says how likely such a result is by chance.',
			advanceOn: 'next'
		}
	]
}
