import type { TutorialEntry } from '#types'

/** Shows the mutations of a gene by guiding the user through the Charts tab, the Genome Browser button, its gene
 * search and the protein view, and shows how to read the mutations, their samples and the legend. For a dataset that
 * has mutations (queries.snvindel) and shows their track when the genome browser opens, and that lets the user choose
 * between the protein and the genomic view (no queries.gbRestrictMode). A dataset that opens the browser without the
 * track inserts the steps that turn it on. One that has a single view removes the pick-view step, and moves on from
 * the search when the count of the mutations shows */
export const genomeBrowserTour: TutorialEntry = {
	id: 'genomeBrowser',
	title: 'Explore genomic alterations',
	subtitle: 'See the mutations of a gene across samples',
	steps: [
		{
			id: 'intro',
			type: 'info',
			title: 'Genomic alterations',
			text: 'The genome browser shows the mutations of a gene in the samples of this dataset. This tour takes four steps: open the Charts tab, open the Genome Browser, search for a gene, and pick the protein view.'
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
			id: 'genome-browser-button',
			type: 'highlight',
			target: 'sjpp-chart-btn-genome-browser',
			title: '2. Genome Browser',
			text: 'Click the <b>Genome Browser</b> button to open a browser.',
			advanceOn: 'click'
		},
		// the browser is made after its code loads
		{ id: 'wait-for-search', type: 'waitFor', target: 'sjpp-gb-genesearch', timeoutMs: 15000 },
		{
			id: 'search-gene',
			type: 'highlight',
			target: 'sjpp-gb-genesearch',
			title: '3. Search a gene',
			text: 'Type the name of a gene, such as <b>TP53</b>, and pick it from the list of matches. The next step opens when you have.',
			// the list of matches opens under the search box, so the popover is above it
			side: 'top',
			// the buttons of the two views are shown once a gene is found
			advanceOn: { visible: 'sjpp-gb-proteinview-btn' }
		},
		{
			id: 'pick-view',
			type: 'highlight',
			target: 'sjpp-gb-proteinview-btn',
			title: '4. Protein view',
			text: 'Click <b>Protein view</b> to see the mutations along the protein. The genomic view, next to it, shows them along the chromosome, with the introns of the gene.',
			advanceOn: 'click'
		},
		// the mutations are loaded from the server after the browser opens, and their count is shown once they are drawn
		{ id: 'wait-for-mutations', type: 'waitFor', target: 'sjpp-mds3tk-variants-label', timeoutMs: 30000 },
		{
			id: 'mutations',
			type: 'highlight',
			target: 'sjpp_block_svg',
			title: 'The mutations',
			text: 'Each disc is a mutation, placed at the amino acid that it changes, above the protein and its domains. The number in a disc is how many samples have the mutation, and a disc with more samples is larger. The color is the type of mutation. Click a disc for the details of the mutation and its samples.',
			advanceOn: 'next'
		},
		{
			id: 'samples',
			type: 'highlight',
			target: 'sjpp-mds3tk-samples-label',
			title: 'The samples',
			text: 'This is the number of samples that have a mutation of the gene. Click it to summarize these samples by their variables, such as the diagnosis, and to list them.',
			// the summary opens under the number, so the popover is above it
			side: 'top',
			advanceOn: 'next'
		},
		{
			id: 'legend',
			type: 'highlight',
			// the name and the items of the row are two cells of a table
			target: ['sjpp-mds3tk-legend-header-mclass', 'sjpp-mds3tk-legend-item-holder-Mutation'],
			title: 'The legend',
			text: 'The legend has the color of each type of mutation, and how many mutations of that type are shown. Click a type to hide it, or to show it alone.',
			advanceOn: 'next'
		},
		{
			id: 'filter',
			type: 'highlight',
			target: 'sjpp-new-filter-btn',
			title: 'Compare groups of samples',
			text: 'A filter limits the browser to some of the samples, such as those of one diagnosis, so that it shows their mutations only. Open another genome browser to see two groups side by side.',
			advanceOn: 'next'
		}
	]
}
