import type { TutorialEntry } from '#types'

/** Opens a survival plot by guiding the user through the Charts tab, the Survival button and its list of survival
 * variables, and shows how to read the curve and how to compare groups. For a dataset that has survival variables,
 * so that it has the Survival chart button */
export const survivalTour: TutorialEntry = {
	id: 'survival',
	title: 'Plot a survival curve',
	subtitle: 'See how survival changes over time',
	steps: [
		{
			id: 'intro',
			type: 'info',
			title: 'Survival plot',
			text: 'A survival plot shows how the probability of being free of an event, such as relapse or death, changes over time. This tour takes three steps: open the Charts tab, open Survival, and pick a survival variable.'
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
			id: 'survival-button',
			type: 'highlight',
			target: 'sjpp-chart-btn-survival',
			title: '2. Survival',
			text: 'Click the <b>Survival</b> button to see the survival variables of this dataset.',
			advanceOn: 'click'
		},
		// the list of variables is shown after its code and its variables load
		{ id: 'wait-for-variables', type: 'waitFor', target: 'sjpp-term-picker', timeoutMs: 15000 },
		{
			id: 'pick-variable',
			type: 'highlight',
			target: 'sjpp-term-picker',
			title: '3. Pick a survival variable',
			text: 'A survival variable is an event and the time until it happens, such as overall survival. Click a <b>+</b> to see the variables under it, then click a blue variable button. The plot opens as soon as you pick one.',
			advanceOn: { chartType: 'survival' }
		},
		// the curve is computed on the server
		{ id: 'wait-for-plot', type: 'waitFor', target: 'sjpp-survival-plotDiv', timeoutMs: 30000 },
		{
			id: 'plot',
			type: 'highlight',
			target: 'sjpp-survival-plotDiv',
			title: 'The survival curve',
			text: 'The curve starts at 1 and steps down at each event. A tick on the curve is a censored sample: one that was followed up to that time without the event. The band around the curve is its 95% confidence interval. The numbers under the chart are the samples still at risk at each time, and how many were censored by then.',
			advanceOn: 'next'
		},
		{
			id: 'compare',
			type: 'highlight',
			target: 'sjpp-plot-controls-burger',
			title: 'Compare groups',
			text: 'This button opens the settings of the plot. Overlay another variable there, such as sex or a subtype, to draw a curve for each of its groups, with a log-rank test of the difference between them.',
			advanceOn: 'next'
		}
	]
}
