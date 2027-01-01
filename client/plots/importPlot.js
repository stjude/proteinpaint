export async function importPlot(chartType, notFoundMessage = '') {
	// TODO: move to dynamic import of exact plot names here, instead of string-pattern,
	// so that the bundler does not have to guess code file extension, directory names and letter casing
	switch (chartType) {
		case 'aggMatrixInput':
			return await import('./aggMatrixInput/AggMatrixInput.ts')

		case 'aggregateMatrix':
			return await import('./aggregateMatrix/AggregateMatrix.ts')

		case 'animatedBubbleChart':
			return await import(`./animatedBubbleChart.ts`)

		case 'brainImaging':
			return await import('./brainImaging.ts')

		case 'brainRegions':
			return await import('./brainRegions.ts')

		case 'barchart':
			return await import(`./barchart/barchart.ts`)

		case 'boxplot':
			return await import(`./boxplot/BoxPlot.ts`)

		case 'bubbleHeatmap':
			return await import('./bubbleHeatmap.ts')

		case 'cellTypeBubbleHeatmap':
			return await import('./cellTypeBubbleHeatmap.ts')

		case 'correlationVolcano':
			return await import(`./corrVolcano/CorrelationVolcano.ts`)

		case 'cuminc':
			return await import(`./cuminc/Cuminc.ts`)

		case 'dataDownload':
			return await import(`./dataDownload.ts`)

		case 'DEinput':
			return await import(`./DEinput.ts`)

		case 'dictionary':
			return await import(`./dictionary.js`)

		case 'differentialAnalysis':
			return await import(`./diffAnalysis/DifferentialAnalysis.ts`)

		case 'diffExpression':
			return await import(`./diffExpression/DiffExpression.ts`)

		case 'diffMethylation':
			return await import('./diffMethylation/DiffMethylation.ts')

		case 'Disco':
			return await import('./disco/Disco.ts')

		case 'methylationLinks':
			return await import('./methylationLinks/MethylationLinks.ts')

		case 'methylationStarburst':
			return await import('./methylationStarburst/MethylationStarburst.ts')

		case 'dmr':
			return await import('./dmr/DmrPlot.ts')

		case 'facet':
			return await import('./facet.ts')

		case 'GeneExpInput':
			return await import(`./GeneExpInput.ts`)

		case 'geneRanking':
			return await import(`./geneRanking.ts`)

		case 'genomeBrowser':
			return await import('./gb/GB.ts')

		case 'geomap':
			return await import('./geomap/Geomap.ts')

		case 'grin2':
			return await import('./grin2/grin2.ts')

		case 'gsea':
			return await import(`./gsea/GSEA.ts`)

		case 'imagePlot':
			return await import('./imagePlot.ts')

		case 'singleCellDiffExpression':
			return await import('./singleCellDiffExpression/SingleCellDiffExpression.ts')

		case 'lrChord':
			return await import('./lrChord/LRChord.ts')

		case 'numericDictTermCluster':
			return await import(`./numericDictTermCluster.ts`)

		case 'profileBarchart2':
			return await import('./profile/barchart2.ts')

		case 'profileForms':
			return await import('./profile/profileForms.ts')

		case 'profileForms3':
			return await import('./profile/form3.ts')

		case 'profilePlot':
			return await import('./profile/profilePlot.ts')

		case 'profilePolar2':
			return await import('./profile/polar2.ts')

		case 'profileRadar2':
			return await import('./profile/radar2.ts')

		case 'profileRadarFacility2':
			return await import('./profile/radarFacility2.ts')

		case 'proteinView':
			return await import(`./proteinView.ts`)

		case 'proteomeAbundance':
			return await import(`./proteomeAbundance.ts`)

		case 'proteomeCohortCompare':
			return await import('./proteomeCohortCompare.ts')

		case 'ProteomeInput':
			return await import('./ProteomeInput.ts')

		case 'regression':
			return await import(`./regression/Regression.ts`)

		case 'report':
			return await import(`./report/report.ts`)

		case 'runChart2': //See frequencyChart
		case 'frequencyChart':
			return await import(`./runChart2/RunChart2.ts`)

		case 'sampleView':
			return await import(`./sampleView/sampleView.ts`)

		case 'sampleScatter':
			return await import(`./scatter/scatter.js`)

		case 'sc':
			return await import('./sc/SC.ts')

		case 'studyCatalog':
			return await import('./studyCatalog.ts')

		case 'cohortSunburst':
			return await import('./cohortSunburst.ts')

		case 'summarizeCnvGeneexp':
			return await import(`./summarizeCnvGeneexp.ts`)

		case 'summarizeGeneexpSurvival':
			return await import(`./summarizeGeneexpSurvival.ts`)

		case 'summarizeMutationDiagnosis':
			return await import(`./summarizeMutationDiagnosis.ts`)

		case 'summarizeMutationSurvival':
			return await import(`./summarizeMutationSurvival.ts`)

		case 'summarizeMutationCnv':
			return await import(`./summarizeMutationCnv.ts`)

		case 'summaryInput':
			return await import(`./summaryInput.ts`)

		case 'summary':
			return await import(`./summary.ts`)

		case 'sunburst':
			return await import('./sunburst/sunburst.ts')

		case 'swimmer':
			return await import('./swimmer.ts')

		case 'chemicalSensitivity':
			return await import('./chemicalSensitivity.ts')

		case 'survival':
			return await import(`./survival/survival.js`)

		case 'table':
			return await import(`./table.js`)

		case 'violin':
			return await import(`./violin/Violin.ts`)

		case 'volcano':
			return await import(`./volcano/Volcano.ts`)

		case 'wsi':
			return await import('./w2/Wsi.ts')

		default:
			// temporary option to force an error, to bypass the default filename matching
			if (notFoundMessage) throw notFoundMessage

			// TODO: should always throw here once all chart types are handled separately as cases;
			// the pattern matching below is problematic because:
			// - it matches non-plot code file names
			// - it assumes a non-typescript, .js file extension
			// - it doesn't handle plot code that are organized under its own subdirectory
			return await import(`../plots/${chartType}.js`)
	}
}
