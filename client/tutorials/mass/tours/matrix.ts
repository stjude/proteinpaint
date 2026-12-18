import type { TutorialEntry } from '#types'

/** Opens a pre-built sample matrix by guiding the user through the Charts tab and the Sample Matrix menu.
 * For a dataset that has pre-built matrix plots (termdbConfig.matrixplots) */
export const matrixTour: TutorialEntry = {
	id: 'matrix',
	title: 'Explore the sample matrix',
	subtitle: 'Open a matrix of samples and their variables',
	steps: [
		{
			id: 'intro',
			type: 'info',
			title: 'The sample matrix',
			text: 'A sample matrix shows many samples at once: each column is a sample and each row is a variable. This tour takes three steps: open the Charts tab, open the Sample Matrix menu, and pick a matrix.'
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
			id: 'sample-matrix',
			type: 'highlight',
			target: 'sjpp-chart-btn-sample-matrix',
			title: '2. Sample Matrix',
			text: 'Click <b>Sample Matrix</b> to see the matrices that are ready to open.',
			advanceOn: 'click'
		},
		// the menu is made after its code loads
		{ id: 'wait-for-menu', type: 'waitFor', target: 'sjpp-matrix-prebuilt-plots', timeoutMs: 15000 },
		{
			id: 'pick-matrix',
			type: 'highlight',
			target: 'sjpp-matrix-prebuilt-plots',
			title: '3. Pick a matrix',
			text: 'Click the name of a matrix to open it. The matrix opens as soon as you pick one.',
			advanceOn: { chartType: 'matrix' }
		},
		// the matrix loads and draws its data after it opens. The labels of the rows are drawn last, and are visible
		// only when the matrix is shown in place of its loading message
		{ id: 'wait-for-matrix', type: 'waitFor', target: 'sjpp-matrix-label-left', timeoutMs: 30000 },
		{
			id: 'matrix',
			type: 'highlight',
			target: 'sjpp-sandbox-body',
			title: 'The matrix',
			text: 'Each column is a sample and each row is a variable. Hover over a cell to see its value, and click a label to change or remove a row.',
			advanceOn: 'next'
		}
	]
}
