import type { TutorialEntry } from '#types'

/** Opens a pre-built sample scatter plot by guiding the user through the Charts tab and the Sample Scatter menu, and
 * shows what the plot and its controls do. For a dataset that has pre-built scatter plots (termdbConfig.scatterplots)
 * and also lets the user plot two variables, so that its chart button is named Sample Scatter and opens a menu */
export const scatterTour: TutorialEntry = {
	id: 'scatter',
	title: 'Explore the sample scatter',
	subtitle: 'See how samples cluster',
	steps: [
		{
			id: 'intro',
			type: 'info',
			title: 'The sample scatter',
			text: 'A sample scatter plot places each sample as a dot, so that samples that are alike are close together. This tour takes three steps: open the Charts tab, open the Sample Scatter menu, and pick a plot.'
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
			id: 'sample-scatter',
			type: 'highlight',
			// the button is named by the dataset
			target: 'chart-btn:sampleScatter',
			title: '2. Sample Scatter',
			text: 'Click the button of the sample scatter to see the plots that are ready to open.',
			advanceOn: 'click'
		},
		// the menu is made after its code loads
		{ id: 'wait-for-menu', type: 'waitFor', target: 'sjpp-scatter-plots', timeoutMs: 15000 },
		{
			id: 'pick-scatter',
			type: 'highlight',
			target: 'sjpp-scatter-plots',
			title: '3. Pick a plot',
			text: 'Click the name of a plot to open it. The plot opens as soon as you pick one.',
			advanceOn: { chartType: 'sampleScatter' }
		},
		// the plot loads its samples after it opens, and shows the container of its chart and legend once they are drawn
		{ id: 'wait-for-scatter', type: 'waitFor', target: 'sjpp-scatter-main-div', timeoutMs: 30000 },
		{
			id: 'plot',
			type: 'highlight',
			target: 'sjpp-scatter-main-div',
			title: 'The plot',
			text: 'Each dot is a sample. Hover over a dot to see its details. The legend shows what the colors mean, and clicking a name in it hides those samples.',
			advanceOn: 'next'
		},
		{
			id: 'controls',
			type: 'highlight',
			target: 'sjpp-scatter-tools-div',
			title: 'The tools',
			text: 'The menu button opens the settings, where you can color the dots by another variable and change their shape or size. The other buttons download the plot, reset it, zoom in and out, and select a region of dots.',
			advanceOn: 'next'
		}
	]
}
