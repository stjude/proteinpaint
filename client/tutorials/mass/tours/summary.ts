import type { TutorialEntry } from '#types'

/** Opens a plot of a variable by guiding the user through the Charts tab, the list of variables, and picking one.
 * The plot is a summary plot, or a survival plot for a survival variable. */
export const summaryTour: TutorialEntry = {
	id: 'summary',
	title: 'Summarize a variable',
	subtitle: 'Pick a variable and see its chart',
	steps: [
		{
			id: 'intro',
			type: 'info',
			title: 'Summarize a variable',
			text: 'This tour takes four steps: open the Charts tab, open the list of variables, pick one, and see its chart.'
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
			id: 'data-variables',
			type: 'highlight',
			// the button is Data Variables or Data Dictionary, by dataset
			target: 'chart-btn:dictionary',
			title: '2. Variables',
			text: 'Click the button that lists the variables of this dataset, to browse them.',
			advanceOn: 'click'
		},
		// the list of variables takes a moment to load
		{ id: 'wait-for-variables', type: 'waitFor', target: 'sjpp-dictionary-tree', timeoutMs: 15000 },
		{
			id: 'pick-variable',
			type: 'highlight',
			target: 'sjpp-dictionary-tree',
			title: '3. Pick a variable',
			text: 'See more terms by clicking on the + signs. When the variable of interest is found, click on the blue variable button. The chart opens as soon as you pick one.',
			// a survival variable makes a survival plot, any other a summary plot
			advanceOn: { chartType: ['summary', 'survival'] }
		},
		// the sandbox of the plot has the chart type in its testid, and the chart type depends on the variable that the
		// user picked, so the step points at the plot area that every sandbox has
		{
			id: 'plot',
			type: 'highlight',
			target: 'sjpp-sandbox-body',
			title: '4. The plot',
			text: 'This is the plot of the variable that you picked, a summary plot or, for a survival variable, a survival plot. Use the buttons in the control panel to change the chart or open another one from the buttons under the Charts tab.',
			advanceOn: 'next'
		}
	]
}
